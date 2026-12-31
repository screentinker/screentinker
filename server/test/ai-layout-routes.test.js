'use strict';

/*
 * The planned AI generators end to end: POST /api/ai/generate-slide and /generate-design against a
 * STUB OpenAI-compatible server on 127.0.0.1. No real provider is called and no real key exists.
 *
 * The stub answers by which prompt it was sent (plan, fill, critique or the old one-shot), so each
 * test can script exactly what a model would say, including junk.
 */

const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-ai-layout-' + crypto.randomBytes(4).toString('hex'));
process.env.JWT_SECRET = 'test-secret-ai-layout-routes';
process.env.NODE_ENV = 'test';
process.env.SELF_HOSTED = 'true';   // plain fetch to the loopback stub, as a self-hosted instance does

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');

// A 1x1 PNG, for the image endpoint.
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
// Built at runtime so no key-shaped literal sits in the source.
const KEY = ['sk', 'stub', crypto.randomBytes(10).toString('hex')].join('-');

/* ------------------------------------------------------------------ the stub server */

const stub = { calls: [], answer: null, cutOff: 0 };
const kindOf = (body) => {
  const sys = (body.messages || []).find((m) => m.role === 'system');
  const s = sys ? String(sys.content) : '';
  if (/You plan the LAYOUT/.test(s)) return 'plan';
  if (/You fill in a digital sign/.test(s)) return 'fill';
  if (/You review a computed digital-sign layout/.test(s)) return 'critique';
  return 'oneshot';
};
const srv = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    let body = {};
    try { body = JSON.parse(raw || '{}'); } catch { /* */ }
    const kind = req.url.endsWith('/images/generations') ? 'image' : kindOf(body);
    stub.calls.push({ url: req.url, kind, body, t: Date.now() });
    let a = stub.answer ? stub.answer(kind, body) : null;
    // { slow: ms, then: answer } answers late, like a slow local model. A caller that gives up
    // closes the connection first, which is counted.
    const delay = a && a.slow ? a.slow : 0;
    if (a && a.slow) a = a.then;
    res.on('close', () => { if (!res.writableEnded) stub.cutOff++; });
    setTimeout(() => {
      if (res.destroyed) return;
      if (a && a.status) { res.writeHead(a.status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'boom' } })); return; }
      if (kind === 'image') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ created: 1, data: [{ b64_json: PNG_B64 }] })); return; }
      const content = a == null ? '' : (typeof a === 'string' ? a : JSON.stringify(a));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }));
    }, delay);
  });
});
let BASE;
let server;
let PORT;
let db;
let tokens;
const WS = 'ws-ai-layout';

before(async () => {
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${srv.address().port}/v1`;
  ({ db } = require('../db/database'));
  const express = require('express');
  const { requireAuth, generateToken } = require('../middleware/auth');
  const { resolveTenancy } = require('../lib/tenancy');
  const { encrypt } = require('../lib/secretbox');
  const O = 'org-ai-layout';
  db.prepare("INSERT OR IGNORE INTO users (id,email,password_hash,role,name) VALUES (?,?,'x','user','ed')").run('u-lay-ed', 'ed@layout.local');
  db.prepare("INSERT OR IGNORE INTO users (id,email,password_hash,role,name) VALUES (?,?,'x','user','ad')").run('u-lay-ad', 'ad@layout.local');
  db.prepare("INSERT OR IGNORE INTO users (id,email,password_hash,role,name) VALUES (?,?,'x','user','vi')").run('u-lay-vi', 'vi@layout.local');
  db.prepare('INSERT OR IGNORE INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(O, 'Org', 'u-lay-ad');
  db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS, O, 'Main');
  db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_editor')").run(WS, 'u-lay-ed');
  db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_admin')").run(WS, 'u-lay-ad');
  db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_viewer')").run(WS, 'u-lay-vi');
  db.prepare('INSERT OR REPLACE INTO ai_settings (workspace_id, base_url, api_key_enc, model) VALUES (?,?,?,?)').run(WS, BASE, encrypt(KEY), 'stub-chat-1');
  const tok = (id) => generateToken(db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(id), WS);
  tokens = { editor: tok('u-lay-ed'), admin: tok('u-lay-ad'), viewer: tok('u-lay-vi') };
  const app = express();
  app.use(express.json());
  app.use('/api/ai', requireAuth, resolveTenancy, require('../routes/ai'));
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  PORT = server.address().port;
});
after(() => {
  server && server.close();
  srv.close();
  try { fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); } catch { /* */ }
});
const BUDGET = require('../routes/ai')._layoutBudget;
const BUDGET_DEFAULT = { ...BUDGET };
const withBudget = (b) => Object.assign(BUDGET, BUDGET_DEFAULT, b);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  stub.calls.length = 0;
  stub.answer = null;
  stub.cutOff = 0;
  Object.assign(BUDGET, BUDGET_DEFAULT);
  db.prepare('UPDATE ai_settings SET layout_review = NULL, image_base_url = NULL, image_provider = NULL, image_model = NULL WHERE workspace_id = ?').run(WS);
  try { db.prepare('DELETE FROM a11y_settings WHERE workspace_id = ?').run(WS); } catch { /* */ }
});

async function call(method, p, who, body) {
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens[who]}` },
    body: body == null ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await r.json(); } catch { /* */ }
  return { status: r.status, json };
}

/* ------------------------------------------------------------------ scripted model answers */

const SCOREBOARD_PLAN = { rows: [
  { height: 2, regions: [{ id: 'home_name', width: 3, purpose: 'Home team' }, { id: 'period', width: 2, purpose: 'Period' }, { id: 'away_name', width: 3, purpose: 'Away team' }] },
  { height: 5, regions: [{ id: 'home_score', width: 3, purpose: 'Home score' }, { id: 'game_clock', width: 2, purpose: 'Clock' }, { id: 'away_score', width: 3, purpose: 'Away score' }] },
  { height: 2, regions: [{ id: 'home_fouls', width: 1, purpose: 'Home fouls' }, { id: 'home_timeouts', width: 1, purpose: 'Home timeouts' }, { id: 'away_timeouts', width: 1, purpose: 'Away timeouts' }, { id: 'away_fouls', width: 1, purpose: 'Away fouls' }] },
] };
const SCOREBOARD_FILL = {
  background: '#0B1220',
  regions: {
    home_name: { elements: [{ role: 'label', text: 'HOME', size: 'lg', color: '#FFFFFF' }] },
    away_name: { elements: [{ role: 'label', text: 'AWAY', size: 'lg', color: '#FFFFFF' }] },
    period: { elements: [{ role: 'label', text: 'PERIOD', size: 'sm' }, { role: 'value', text: '1', field: 'period', size: 'lg' }] },
    home_score: { fill: '#1E293B', elements: [{ role: 'value', text: '0', field: 'home_score', size: 'xl', color: '#FACC15' }] },
    away_score: { fill: '#1E293B', elements: [{ role: 'value', text: '0', field: 'away_score', size: 'xl', color: '#FACC15' }] },
    game_clock: { elements: [{ role: 'value', text: '10:00', field: 'game_clock', size: 'xl', color: '#EF4444' }] },
    home_fouls: { elements: [{ role: 'label', text: 'FOULS' }, { role: 'value', text: '0', field: 'home_fouls', size: 'md' }] },
    home_timeouts: { elements: [{ role: 'label', text: 'TIMEOUTS' }, { role: 'value', text: '3', field: 'home_timeouts', size: 'md' }] },
    away_timeouts: { elements: [{ role: 'label', text: 'TIMEOUTS' }, { role: 'value', text: '3', field: 'away_timeouts', size: 'md' }] },
    away_fouls: { elements: [{ role: 'label', text: 'FOULS' }, { role: 'value', text: '0', field: 'away_fouls', size: 'md' }] },
  },
};
const ONE_SHOT_SLIDE = { background: '#102030', elements: [{ slot: 'title', kind: 'head', box: { x: 10, y: 10, w: 80 }, style: { size_cqw: 6 } }], fields: { title: 'Hello' } };
const ONE_SHOT_DESIGN = { background: '#102030', elements: [{ type: 'text', x: 10, y: 10, text: 'Hello', fontSize: 80, color: '#FFFFFF', bold: true }] };

const scoreboard = (kind) => (kind === 'plan' ? SCOREBOARD_PLAN : kind === 'fill' ? SCOREBOARD_FILL : null);
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/* ------------------------------------------------------------------ slides */

test('SCOREBOARD slide: plan + fill, separate centred score elements with live fields', async () => {
  stub.answer = scoreboard;
  const r = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'A basketball scoreboard for our gym', width: 1792, height: 1008 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(stub.calls.map((c) => c.kind), ['plan', 'fill'], 'two passes, no fallback');
  // Context reached the model: the canvas and the archetype hint.
  const planSys = stub.calls[0].body.messages[0].content;
  assert.match(planSys, /1792x1008/);
  assert.match(planSys, /m away/);
  assert.match(planSys, /sports scoreboard/);
  assert.match(stub.calls[1].body.messages[0].content, /- home_score/);

  const { template, fields, layout } = r.json;
  assert.equal(layout.planned, true);
  assert.equal(layout.archetype, 'scoreboard');
  const el = (slot) => template.elements.find((e) => e.slot === slot);
  const home = el('home_score');
  const away = el('away_score');
  assert.ok(home && away, 'separate home and away score elements');
  assert.equal(fields.home_score, '0');
  assert.equal(fields.away_score, '0');
  for (const f of ['game_clock', 'period', 'home_fouls', 'away_fouls', 'home_timeouts', 'away_timeouts']) assert.ok(f in fields, f);
  for (const e of [home, away, el('game_clock')]) {
    assert.equal(e.kind, 'stat');
    assert.equal(e.style.align, 'center', 'centred in its region');
  }
  assert.equal(home.style.size_cqw, away.style.size_cqw, 'same size on both sides');
  assert.ok(home.style.size_cqw > el('game_clock').style.size_cqw, 'the scores are the biggest');
  // Score boxes sit inside their panels and on opposite sides; boxes do not overlap.
  const panels = template.elements.filter((e) => e.kind === 'box');
  assert.equal(panels.length, 2);
  const within = (e, p) => e.box.x >= p.box.x && e.box.x + e.box.w <= p.box.x + p.box.w && e.box.y >= p.box.y && e.box.y <= p.box.y + p.box.h;
  assert.ok(within(home, panels[0]) && within(away, panels[1]));
  // Text boxes (x, y, w; height from the font) never overlap one another.
  const texts = template.elements.filter((e) => e.kind !== 'box' && e.kind !== 'rule');
  const rect = (e) => ({ x: e.box.x, y: e.box.y, w: e.box.w, h: e.style.size_cqw * 1.08 * (1792 / 1008) * String(fields[e.slot]).split('\n').length });
  for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
    assert.ok(!overlap(rect(texts[i]), rect(texts[j])), `${texts[i].slot} overlaps ${texts[j].slot}`);
  }
  assert.equal(texts.length, 15, 'one element per value');
});

test('junk plan, no recognisable sign type: falls back to the one-shot prompt', async () => {
  stub.answer = (kind) => (kind === 'plan' ? 'I would love to help you plan!' : ONE_SHOT_SLIDE);
  const r = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'something lovely' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(stub.calls.map((c) => c.kind), ['plan', 'oneshot']);
  assert.equal(r.json.layout.planned, false);
  assert.equal(Object.values(r.json.fields)[0], 'Hello');
});

test('junk plan for a recognised sign type: the starter grid is filled instead', async () => {
  stub.answer = (kind) => (kind === 'plan' ? '{"nope":' : kind === 'fill' ? SCOREBOARD_FILL : null);
  const r = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'hockey scoreboard' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(stub.calls.map((c) => c.kind), ['plan', 'fill']);
  assert.equal(r.json.layout.planned, true);
  assert.ok(r.json.fields.home_score != null);
});

test('junk fill: falls back to the one-shot prompt, nothing regresses', async () => {
  stub.answer = (kind) => (kind === 'plan' ? SCOREBOARD_PLAN : kind === 'fill' ? { regions: { nope: 1 } } : ONE_SHOT_SLIDE);
  const r = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'scoreboard' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(stub.calls.map((c) => c.kind), ['plan', 'fill', 'oneshot']);
  assert.equal(r.json.layout.planned, false);
});

test('a model that answers the plan prompt with a finished slide is used as is (no second call)', async () => {
  stub.answer = () => ONE_SHOT_SLIDE;
  const r = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'welcome' });
  assert.equal(r.status, 200);
  assert.equal(stub.calls.length, 1);
});

test('an unreachable or failing endpoint is reported, not retried through every pass', async () => {
  stub.answer = () => ({ status: 500 });
  const r = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'scoreboard' });
  assert.notEqual(r.status, 200);
  assert.match(r.json.error, /AI endpoint error 500/);
  assert.equal(stub.calls.length, 1);
});

test('the viewing distance comes from the workspace accessibility settings', async () => {
  db.prepare('INSERT OR REPLACE INTO a11y_settings (workspace_id, viewing_distance_m, screen_diagonal_in) VALUES (?, 7, 75)').run(WS);
  stub.answer = scoreboard;
  await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'scoreboard' });
  assert.match(stub.calls[0].body.messages[0].content, /7 m away on a 75-inch screen/);
  // The request can override it.
  stub.calls.length = 0;
  await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'scoreboard', viewing_distance_m: 12 });
  assert.match(stub.calls[0].body.messages[0].content, /12 m away/);
});

/* ------------------------------------------------------------------ designer */

test('SCOREBOARD design: two separate "0" score elements, centred in their halves', async () => {
  stub.answer = scoreboard;
  const r = await call('POST', '/api/ai/generate-design', 'editor', { prompt: 'Basketball scoreboard' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(stub.calls.map((c) => c.kind), ['plan', 'fill']);
  assert.match(stub.calls[0].body.messages[0].content, /1920x1080/);
  const d = r.json;
  assert.equal(d.layout.planned, true);
  const scores = d.elements.filter((e) => e.type === 'text' && e.text === '0' && e.fontSize >= 150);
  assert.equal(scores.length, 2, 'home and away are separate, big elements');
  const panels = d.elements.filter((e) => e.type === 'shape');
  const L = require('../lib/ai-layout');
  for (const [s, p] of [[scores[0], panels[0]], [scores[1], panels[1]]]) {
    const w = L.textWidthEm(s.text, s.bold) * s.fontSize / 10;
    assert.ok(Math.abs(s.x + w / 2 - (p.x + p.width / 2)) < 0.6, 'horizontally centred on its panel');
  }
  for (const e of d.elements) assert.ok(e.x >= 0 && e.x <= 95 && e.y >= 0 && e.y <= 95);
  assert.ok(!d.elements.some((e) => e.type === 'text' && /\|/.test(e.text)), 'no crammed "a | b | c" line');
});

test('design: junk plan falls back to the old one-shot prompt and its sanitiser', async () => {
  stub.answer = (kind) => (kind === 'plan' ? 'no' : ONE_SHOT_DESIGN);
  const r = await call('POST', '/api/ai/generate-design', 'editor', { prompt: 'a calm lake' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(stub.calls.map((c) => c.kind), ['plan', 'oneshot']);
  assert.equal(r.json.layout.planned, false);
  assert.equal(r.json.elements[0].text, 'Hello');
  assert.match(stub.calls[1].body.messages[0].content, /one text element per piece of information/);
});

test('design: model text is flattened and colours checked on the planned path too', async () => {
  stub.answer = (kind) => (kind === 'plan' ? { rows: [{ regions: [{ id: 'main' }] }] }
    : { background: 'url(javascript:x)', regions: { main: { fill: '#FFFFFF', elements: [{ role: 'headline', text: '<img src=x onerror=alert(1)>Hi', color: '#FEFEFE' }] } } });
  const r = await call('POST', '/api/ai/generate-design', 'editor', { prompt: 'hello' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const t = r.json.elements.find((e) => e.type === 'text');
  assert.equal(t.text, 'Hi');
  assert.equal(r.json.background, '#111827');
  const C = require('../lib/a11y/contrast');
  assert.ok(C.contrast(t.color, '#FFFFFF') >= 3, 'near-white on white was recoloured');
});

/* ------------------------------------------------------------------ the optional review pass */

test('layout review: admin-only switch, off by default, one extra call when on', async () => {
  let g = await call('GET', '/api/ai/settings', 'editor');
  assert.equal(g.json.layout_review, false);
  assert.equal((await call('PUT', '/api/ai/settings/layout', 'editor', { layout_review: true })).status, 403);
  const p = await call('PUT', '/api/ai/settings/layout', 'admin', { layout_review: true });
  assert.equal(p.status, 200);
  g = await call('GET', '/api/ai/settings', 'admin');
  assert.equal(g.json.layout_review, true);

  stub.answer = (kind, body) => {
    if (kind !== 'critique') return scoreboard(kind);
    const view = JSON.parse(body.messages[1].content);
    assert.ok(Array.isArray(view.elements) && view.elements[0].box, 'the critique sees boxes');
    const clock = view.elements.find((e) => e.region === 'game_clock');
    return { fixes: [{ id: clock.id, color: '#22C55E' }, { id: 12345, remove: true }] };
  };
  const r = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'scoreboard' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(stub.calls.map((c) => c.kind), ['plan', 'fill', 'critique']);
  assert.equal(r.json.layout.reviewed, true);
  assert.equal(r.json.template.elements.find((e) => e.slot === 'game_clock').style.color, '#22C55E');

  // A junk critique leaves the linted layout standing.
  stub.calls.length = 0;
  stub.answer = (kind) => (kind === 'critique' ? 'meh' : scoreboard(kind));
  const r2 = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'scoreboard' });
  assert.equal(r2.status, 200);
  assert.equal(r2.json.fields.home_score, '0');

  assert.equal((await call('PUT', '/api/ai/settings/layout', 'admin', { layout_review: false })).json.layout_review, false);
});

/* ------------------------------------------------------------------ one-shot answers must be real */

const FLAT = { background: '#000000', elements: [{ role: 'value', text: '42' }, { role: 'label', text: 'Score' }] };

test('design: a flat fill-style answer to the plan prompt is not taken as a finished design', async () => {
  stub.answer = (kind) => (kind === 'plan' ? FLAT : ONE_SHOT_DESIGN);
  const r = await call('POST', '/api/ai/generate-design', 'editor', { prompt: 'something lovely' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(stub.calls.map((c) => c.kind), ['plan', 'oneshot']);
  assert.equal(r.json.elements[0].text, 'Hello');
});

test('slides: a flat answer to plan or fill is not stacked up as a slide', async () => {
  stub.answer = (kind) => (kind === 'plan' ? FLAT : ONE_SHOT_SLIDE);
  let r = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'something lovely' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(stub.calls.map((c) => c.kind), ['plan', 'oneshot']);
  assert.equal(Object.values(r.json.fields)[0], 'Hello');

  stub.calls.length = 0;
  stub.answer = (kind) => (kind === 'plan' ? SCOREBOARD_PLAN : kind === 'fill' ? FLAT : ONE_SHOT_SLIDE);
  r = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'scoreboard' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(stub.calls.map((c) => c.kind), ['plan', 'fill', 'oneshot']);
  for (const e of r.json.template.elements) assert.ok(e.box.y < 90, 'nothing piled at the bottom');
});

/* ------------------------------------------------------------------ the Designer's element cap */

test('design: a busy sign keeps every label whole and stays within the cap (lowest priority dropped)', async () => {
  const body = 'Fresh pastries baked every single morning with local butter and seasonal fruit from nearby farms';
  const regions = { title: { elements: [{ role: 'headline', text: 'Our bakery' }] } };
  for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) regions[id] = { fill: '#22303C', elements: [{ role: 'accent' }, { role: 'label', text: `Section ${id.toUpperCase()}` }, { role: 'body', text: body }] };
  stub.answer = (kind) => (kind === 'plan' ? { rows: [
    { height: 1, regions: [{ id: 'title' }] },
    { height: 3, regions: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] },
    { height: 3, regions: [{ id: 'd' }, { id: 'e' }, { id: 'f' }] },
  ] } : { background: '#101820', regions });
  const r = await call('POST', '/api/ai/generate-design', 'editor', { prompt: 'bakery sections' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const L = require('../lib/ai-layout');
  assert.ok(r.json.elements.length <= L.MAX_DESIGN_ELEMENTS);
  assert.ok(r.json.layout.dropped > 0);
  assert.ok(r.json.layout.notes.some((n) => /left out/.test(n)));
  const texts = r.json.elements.filter((e) => e.type === 'text').map((e) => e.text);
  assert.ok(texts.includes('Our bakery'));
  for (const id of ['A', 'B', 'C', 'D', 'E', 'F']) assert.ok(texts.includes(`Section ${id}`), `label ${id} lost`);
  assert.ok(!r.json.layout.notes.some((n) => /shortened/.test(n)), 'no false "shortened" note');
});

/* ------------------------------------------------------------------ time budget and disconnects */

test('a slow model is waited for: a plan inside its cap is used, never swapped for the one-shot', async () => {
  /*
   * Generation is a background job the editor polls, so a slow model costs only time. Before this,
   * a plan past a short cap went to the old single prompt: the slowest models always got the worst
   * layout, and often later. Scaled down here: the plan takes most of its cap and is still used.
   */
  withBudget({ planMs: 3000, fillMs: 3000, oneShotMs: 3000, critiqueMs: 300 });
  stub.answer = (kind) => (kind === 'plan' ? { slow: 1500, then: SCOREBOARD_PLAN } : kind === 'fill' ? { slow: 1500, then: SCOREBOARD_FILL } : ONE_SHOT_SLIDE);
  const r = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'scoreboard' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(stub.calls.map((c) => c.kind), ['plan', 'fill'], 'no one-shot for a slow model');
  assert.equal(r.json.layout.planned, true);
});

test('IMPORTANT: a plan past its cap uses the starter grid for a known sign type; otherwise it ends with "took too long"', async () => {
  // A recognised sign type: the starter grid is filled, and the result is still planned.
  withBudget({ planMs: 300, fillMs: 3000, oneShotMs: 3000, critiqueMs: 300 });
  stub.answer = (kind) => (kind === 'plan' ? { slow: 1500, then: SCOREBOARD_PLAN } : kind === 'fill' ? SCOREBOARD_FILL : ONE_SHOT_SLIDE);
  let r = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'basketball scoreboard' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(stub.calls.map((c) => c.kind), ['plan', 'fill'], 'starter grid, then the fill; no one-shot');
  assert.equal(r.json.layout.planned, true);
  assert.equal(r.json.layout.archetype, 'scoreboard');
  assert.ok(stub.cutOff >= 1, 'the timed-out plan call was cut off upstream');

  // An unrecognised prompt: nothing to fill, so a clear message (400, never a bare 502).
  stub.calls.length = 0;
  stub.answer = (kind) => (kind === 'plan' ? { slow: 1500, then: SCOREBOARD_PLAN } : ONE_SHOT_SLIDE);
  r = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'something lovely' });
  assert.equal(r.status, 400, 'UPSTREAM_STATUS: a proxy keeps the reason');
  assert.match(r.json.error, /took too long/);
  assert.deepEqual(stub.calls.map((c) => c.kind), ['plan'], 'no one-shot after a timeout');
});

test('a fill past its cap ends with "took too long", and junk still gets the one-shot', async () => {
  withBudget({ planMs: 3000, fillMs: 300, oneShotMs: 3000, critiqueMs: 300 });
  stub.answer = (kind) => (kind === 'plan' ? SCOREBOARD_PLAN : kind === 'fill' ? { slow: 1500, then: SCOREBOARD_FILL } : ONE_SHOT_SLIDE);
  let r = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'scoreboard' });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /took too long/);
  assert.deepEqual(stub.calls.map((c) => c.kind), ['plan', 'fill']);

  // A model that answers but cannot follow the planned format still gets the old single prompt.
  stub.calls.length = 0;
  stub.answer = (kind) => (kind === 'plan' ? 'junk' : ONE_SHOT_SLIDE);
  r = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'something lovely' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(stub.calls.map((c) => c.kind), ['plan', 'oneshot']);
  assert.equal(Object.values(r.json.fields)[0], 'Hello');
});

test('generate-slide reports upstream failures as 400 with the reason (a 502 body is replaced by Cloudflare)', async () => {
  stub.answer = () => ({ status: 500 });
  const r = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'scoreboard' });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /AI endpoint error 500/);
});

test('the optional review is skipped when little budget remains', async () => {
  db.prepare('UPDATE ai_settings SET layout_review = 1 WHERE workspace_id = ?').run(WS);
  withBudget({ planMs: 300, fillMs: 300, oneShotMs: 300, critiqueMs: 300, minReviewMs: 5000 });
  stub.answer = scoreboard;
  const r = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'scoreboard' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(stub.calls.map((c) => c.kind), ['plan', 'fill']);
  assert.equal(r.json.layout.reviewed, false);
});

test('when the person goes away, the upstream call is aborted and nothing more is sent', async () => {
  stub.answer = (kind) => (kind === 'plan' ? { slow: 1500, then: SCOREBOARD_PLAN } : SCOREBOARD_FILL);
  for (const route of ['/api/ai/generate-slide', '/api/ai/generate-design']) {
    stub.calls.length = 0;
    stub.cutOff = 0;
    const ac = new AbortController();
    const p = fetch(`http://127.0.0.1:${PORT}${route}`, {
      method: 'POST', signal: ac.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens.editor}` },
      body: JSON.stringify({ prompt: 'scoreboard' }),
    }).catch((e) => e);
    await sleep(250);
    ac.abort();
    await p;
    await sleep(2000);
    assert.equal(stub.cutOff, 1, `${route}: the in-flight plan call was cut off`);
    assert.deepEqual(stub.calls.map((c) => c.kind), ['plan'], `${route}: no fill after the person left`);
  }
});

/* ------------------------------------------------------------------ paid images stop when the person leaves */

function withImages() {
  db.prepare("UPDATE ai_settings SET image_base_url = ?, image_provider = 'openai', image_model = 'stub-image-1' WHERE workspace_id = ?").run(BASE, WS);
}
function leaveAfter(route, body, ms) {
  const ac = new AbortController();
  const p = fetch(`http://127.0.0.1:${PORT}${route}`, {
    method: 'POST', signal: ac.signal,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens.editor}` },
    body: JSON.stringify(body),
  }).catch((e) => e);
  return sleep(ms).then(() => { const at = Date.now(); ac.abort(); return p.then(() => at); });
}

test('generate-layered: leaving after the first image stops every later image call', async () => {
  withImages();
  stub.answer = (kind) => (kind === 'image' ? { slow: 500, then: null } : {
    background_prompt: 'a festival field at dusk', headline: '', subhead: '',
    objects: [{ subject: 'a paper lantern', backdrop: 'magenta', x: 70, y: 40, w: 20, h: 30 }, { subject: 'a drum', backdrop: 'magenta', x: 70, y: 10, w: 10, h: 10 }],
  });
  // A poster prompt (a sports one now goes through the planner, see the next test).
  const leftAt = await leaveAfter('/api/ai/generate-layered', { prompt: 'a summer festival poster', objects: 2 }, 1000);
  await sleep(2500);
  const images = stub.calls.filter((c) => c.kind === 'image');
  assert.ok(images.length >= 1, 'the background image was requested');
  assert.ok(images.length < 3, `${images.length} image calls: the later layers were still generated`);
  assert.equal(images.filter((c) => c.t > leftAt + 50).length, 0, 'no image call started after the person left');
});

test('generate-layered: a scoreboard goes through the planner (every value its own text) over one background picture', async () => {
  /*
   * The report: "Arena scoreboard ... (B3 League style) ... Big home vs away team panels" through
   * Generate layers came back as two small text boxes on a nice background, because this route
   * always made a poster (a headline and a subhead in a fixed corner, plus cut-outs).
   */
  withImages();
  stub.answer = (kind) => (kind === 'plan' ? SCOREBOARD_PLAN : kind === 'fill' ? SCOREBOARD_FILL : null);
  const r = await call('POST', '/api/ai/generate-layered', 'editor',
    { prompt: 'Arena scoreboard screen for a Japanese minor league basketball game (B3 League style), NBA style broadcast look', objects: 3 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(stub.calls.map((c) => c.kind), ['plan', 'fill', 'image'], 'the planner, then ONE image: no cut-outs, no lettering');
  assert.ok(r.json.template.background_content_id, 'the generated background is behind it');
  assert.equal(r.json.layout.planned, true);
  assert.equal(r.json.layout.archetype, 'scoreboard');
  const fields = r.json.fields;
  for (const f of ['home_score', 'away_score', 'game_clock', 'period']) assert.ok(f in fields, `${f} is its own editable text`);
  assert.ok(r.json.template.elements.length >= 8, `${r.json.template.elements.length} elements, not two`);
  assert.equal(r.json.template.elements.filter((e) => e.kind === 'image' || e.kind === 'lettering').length, 0);
  assert.ok(r.json.notes.some((n) => /scoreboard/.test(n)), 'it says why the cut-outs were left out');

  // A failed background still returns the layout, on its own colour, with a note.
  stub.calls.length = 0;
  stub.answer = (kind) => (kind === 'plan' ? SCOREBOARD_PLAN : kind === 'fill' ? SCOREBOARD_FILL : { status: 500 });
  const r2 = await call('POST', '/api/ai/generate-layered', 'editor', { prompt: 'NBA style score bug', objects: 3 });
  assert.equal(r2.status, 200, JSON.stringify(r2.json));
  assert.equal(r2.json.template.background_content_id || null, null);
  assert.ok(r2.json.notes.some((n) => /background picture could not be generated/.test(n)));
});

test('the scoreboard words include leagues and broadcast terms', () => {
  const L = require('../lib/ai-layout');
  for (const p of ['NBA style graphics', 'B3 League game screen', 'B.League arena', 'an NFL score bug', 'jumbotron for the game', 'basketball scoreboard']) {
    assert.equal((L.detectArchetype(p) || {}).id, 'scoreboard', p);
  }
  assert.equal(L.detectArchetype('a summer festival poster'), null);
});

test('generate-design: leaving during the image phase aborts the image calls in flight', async () => {
  withImages();
  stub.answer = (kind) => (kind === 'plan' ? { rows: [{ regions: [{ id: 'main' }] }] }
    : kind === 'fill' ? { background: '#000000', background_prompt: 'a calm lake at dawn', regions: { main: { elements: [{ role: 'headline', text: 'Hello' }] } } }
    : { slow: 1500, then: null });
  await leaveAfter('/api/ai/generate-design', { prompt: 'a calm lake' }, 400);
  await sleep(800);
  const images = stub.calls.filter((c) => c.kind === 'image');
  assert.equal(images.length, 1);
  assert.equal(stub.cutOff, 1, 'the background image call was cut off upstream');
});

/* ------------------------------------------------------------------ changing a slide that is there (#1342) */

const REFINE = { prompt: 'make the headline bigger', width: 1792, height: 1008, slide: { template: { background: '#102030', elements: [{ slot: 'title', kind: 'head', box: { x: 10, y: 10, w: 80 }, style: { size_cqw: 6, color: '#FFFFFF' } }] }, fields: { title: 'Høstsalg' } } };

test('refine: one call, the slide goes along, and only the changes come back', async () => {
  stub.answer = () => 'Sure! ```json\n{"edits":[{"id":"title","size":8}],"reply":"Made the headline bigger."}\n```';
  const r = await call('POST', '/api/ai/refine-slide', 'editor', { ...REFINE, history: [{ request: 'white text', reply: 'done' }], selected: ['title'] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json, { edits: [{ id: 'title', size: 8 }], remove: [], add: [], reply: 'Made the headline bigger.', notes: [], count: 1 });
  assert.equal(stub.calls.length, 1);
  const [sys, user] = stub.calls[0].body.messages.map((m) => m.content);
  assert.match(sys, /1792x1008/); assert.match(user, /Høstsalg/); assert.match(user, /white text/); assert.match(user, /Request: make the headline bigger$/);
});

test('refine: a viewer may not, and nothing is sent for an empty request or an empty slide', async () => {
  assert.equal((await call('POST', '/api/ai/refine-slide', 'viewer', REFINE)).status, 403);
  assert.equal((await call('POST', '/api/ai/refine-slide', 'editor', { ...REFINE, prompt: '  ' })).status, 400);
  for (const slide of [undefined, null, 'x', {}, { template: { elements: [] } }]) assert.equal((await call('POST', '/api/ai/refine-slide', 'editor', { ...REFINE, slide })).status, 400);
  assert.equal(stub.calls.length, 0);
});

test('refine: junk, no change and a failing endpoint are errors with a reason, never a changed slide', async () => {
  for (const a of ['I cannot do that', '{"edits":[]}', '{"edits":[{"id":"other","size":3}]}', { status: 500 }]) {
    stub.answer = () => a;
    const r = await call('POST', '/api/ai/refine-slide', 'editor', REFINE);
    assert.ok(r.status >= 400 && r.status !== 502, String(r.status)); assert.ok(r.json.error); assert.equal(r.json.edits, undefined);
  }
});
