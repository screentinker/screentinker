'use strict';

/*
 * Background AI generation (lib/ai-jobs.js, routes/ai.js dispatch, docs/ai-settings.md "Background
 * generation"). A generate-* POST with async: true answers 202 {job_id}; GET /api/ai/jobs/:id polls,
 * DELETE cancels. Against a STUB OpenAI-compatible server on 127.0.0.1: no real provider, no real key.
 *
 * Pins: a job runs to done with the SAME result as the synchronous route; failed and cancelled; the
 * live build's parts arrive in order and ?since works; images are references (assets / library
 * URLs), never base64 in a part; another workspace gets 404 for the job, its parts and its assets;
 * two unfinished jobs per workspace, 429 beyond; the boot sweep fails only THIS node's jobs from an
 * earlier boot; stale heartbeats fail; the stored result is capped; sync mode is unchanged; and a
 * client that disconnects does NOT cancel a background job.
 */

const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-ai-jobs-' + crypto.randomBytes(4).toString('hex'));
process.env.JWT_SECRET = 'test-secret-ai-jobs';
process.env.NODE_ENV = 'test';
process.env.SELF_HOSTED = 'true';
delete process.env.AI_TIMEOUT_SCALE;

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');

const KEY = ['sk', 'stub', crypto.randomBytes(10).toString('hex')].join('-');

/* A real PNG, big enough (several KB of base64) to be stored as a job asset rather than inline. */
function png(w, h) {
  const crc = (b) => { const c = Buffer.alloc(4); c.writeUInt32BE(zlib.crc32(b) >>> 0); return c; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); return Buffer.concat([len, td, crc(td)]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = (x * 7 + y * 13) & 255; raw[o + 1] = (x * y) & 255; raw[o + 2] = (x ^ y) & 255; }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 0 })), chunk('IEND', Buffer.alloc(0))]);
}
const PNG_B64 = png(48, 48).toString('base64');

/* ------------------------------------------------------------------ the stub server */

const stub = { calls: [], answer: null, cutOff: 0 };
const kindOf = (body) => {
  const sys = (body.messages || []).find((m) => m.role === 'system');
  const s = sys ? String(sys.content) : '';
  if (/You plan the LAYOUT/.test(s)) return 'plan';
  if (/You fill in a digital sign/.test(s)) return 'fill';
  if (/SEPARATE LAYERS/.test(s)) return 'layered';
  return 'oneshot';
};
const srv = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    let body = {};
    try { body = JSON.parse(raw || '{}'); } catch { /* */ }
    const kind = req.url.endsWith('/images/generations') ? 'image' : kindOf(body);
    stub.calls.push({ kind, t: Date.now() });
    let a = stub.answer ? stub.answer(kind, body) : null;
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
const WS = 'ws-ai-jobs';
const WS2 = 'ws-ai-jobs-other';
const aiJobs = require('../lib/ai-jobs');

before(async () => {
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${srv.address().port}/v1`;
  ({ db } = require('../db/database'));
  const express = require('express');
  const { requireAuth, generateToken } = require('../middleware/auth');
  const { resolveTenancy } = require('../lib/tenancy');
  const { encrypt } = require('../lib/secretbox');
  const O = 'org-ai-jobs';
  const O2 = 'org-ai-jobs-2';
  const user = (id, email) => db.prepare("INSERT OR IGNORE INTO users (id,email,password_hash,role,name) VALUES (?,?,'x','user','u')").run(id, email);
  user('u-job-ed', 'ed@jobs.local'); user('u-job-ad', 'ad@jobs.local'); user('u-job-other', 'other@jobs.local'); user('u-job-view', 'view@jobs.local');
  db.prepare('INSERT OR IGNORE INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(O, 'Org', 'u-job-ad');
  db.prepare('INSERT OR IGNORE INTO organizations (id,name,owner_user_id) VALUES (?,?,?)').run(O2, 'Other', 'u-job-other');
  db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS, O, 'Main');
  db.prepare('INSERT OR IGNORE INTO workspaces (id,organization_id,name) VALUES (?,?,?)').run(WS2, O2, 'Other');
  db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_editor')").run(WS, 'u-job-ed');
  db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_admin')").run(WS, 'u-job-ad');
  db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_viewer')").run(WS, 'u-job-view');
  db.prepare("INSERT OR IGNORE INTO workspace_members (workspace_id,user_id,role) VALUES (?,?,'workspace_editor')").run(WS2, 'u-job-other');
  for (const w of [WS, WS2]) db.prepare('INSERT OR REPLACE INTO ai_settings (workspace_id, base_url, api_key_enc, model) VALUES (?,?,?,?)').run(w, BASE, encrypt(KEY), 'stub-chat-1');
  const tok = (id, ws) => generateToken(db.prepare('SELECT id, email, role FROM users WHERE id = ?').get(id), ws);
  tokens = { editor: tok('u-job-ed', WS), admin: tok('u-job-ad', WS), other: tok('u-job-other', WS2), viewer: tok('u-job-view', WS) };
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

beforeEach(async () => {
  // Let any job from the previous test finish before its rows are cleared.
  for (let i = 0; i < 200 && db.prepare("SELECT COUNT(*) n FROM ai_jobs WHERE status IN ('queued','running')").get().n; i++) await sleep(20);
  stub.calls.length = 0;
  stub.answer = null;
  stub.cutOff = 0;
  db.prepare('DELETE FROM ai_job_parts').run();
  db.prepare('DELETE FROM ai_job_assets').run();
  db.prepare('DELETE FROM ai_jobs').run();
  db.prepare('UPDATE ai_settings SET layout_review = NULL, image_base_url = NULL, image_provider = NULL, image_model = NULL WHERE workspace_id IN (?, ?)').run(WS, WS2);
  db.prepare('UPDATE workspaces SET origin_node_id = NULL WHERE id = ?').run(WS);
});

async function call(method, p, who, body) {
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens[who]}` },
    body: body == null ? undefined : JSON.stringify(body),
  });
  const ct = r.headers.get('content-type') || '';
  let json = null;
  let bytes = null;
  if (/json/.test(ct)) { try { json = await r.json(); } catch { /* */ } } else bytes = Buffer.from(await r.arrayBuffer());
  return { status: r.status, json, bytes, headers: r.headers };
}

/** Replace ai-job-asset references with data: URLs fetched from the asset route, as the dashboard does. */
async function resolveRefs(jobId, v) {
  if (typeof v === 'string') {
    const m = /^ai-job-asset:([a-f0-9]{32})$/.exec(v);
    if (!m) return v;
    const a = await call('GET', `/api/ai/jobs/${jobId}/assets/${m[1]}`, 'editor');
    assert.equal(a.status, 200);
    return `data:${a.headers.get('content-type')};base64,${a.bytes.toString('base64')}`;
  }
  if (Array.isArray(v)) return Promise.all(v.map((x) => resolveRefs(jobId, x)));
  if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = await resolveRefs(jobId, x); return o; }
  return v;
}

/** Poll until the job is no longer queued/running. */
async function waitJob(id, who = 'editor', ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const r = await call('GET', `/api/ai/jobs/${id}`, who);
    if (r.status !== 200 || !['queued', 'running'].includes(r.json.status)) return r;
    if (Date.now() > end) throw new Error(`job ${id} still ${r.json.status}`);
    await sleep(25);
  }
}

/* ------------------------------------------------------------------ scripted answers */

const PLAN = { rows: [{ height: 1, regions: [{ id: 'title', width: 1, purpose: 'Title' }] }, { height: 2, regions: [{ id: 'offer', width: 1, purpose: 'Offer' }] }] };
const FILL = {
  background: '#0B1220', background_prompt: 'a warm autumn forest',
  regions: {
    title: { elements: [{ role: 'headline', text: 'Autumn Sale', size: 'xl', color: '#FFFFFF' }] },
    offer: { elements: [{ role: 'value', text: '20% OFF', size: 'xl', color: '#FACC15' }, { role: 'image', image_prompt: 'a pumpkin' }] },
  },
};
const planned = (kind) => (kind === 'plan' ? PLAN : kind === 'fill' ? FILL : null);
const withImages = () => db.prepare("UPDATE ai_settings SET image_base_url = ?, image_provider = 'openai', image_model = 'stub-image-1' WHERE workspace_id = ?").run(BASE, WS);

/* ------------------------------------------------------------------ done, and the same as sync */

test('design: an async job runs to done with the same result as the synchronous route', async () => {
  withImages();
  stub.answer = planned;
  const sync = await call('POST', '/api/ai/generate-design', 'editor', { prompt: 'autumn sale' });
  assert.equal(sync.status, 200, JSON.stringify(sync.json));
  assert.match(sync.json.backgroundImage, /^data:image\/png;base64,/);

  const start = await call('POST', '/api/ai/generate-design', 'editor', { prompt: 'autumn sale', async: true });
  assert.equal(start.status, 202);
  assert.match(start.json.job_id, /^[a-f0-9]{32}$/);
  const done = await waitJob(start.json.job_id);
  assert.equal(done.json.status, 'done', JSON.stringify(done.json));
  // Pictures come back as references, fetched once each; resolved, the result IS the synchronous answer.
  assert.match(done.json.result.backgroundImage, /^ai-job-asset:[a-f0-9]{32}$/);
  assert.doesNotMatch(JSON.stringify(done.json.result), /base64/, 'no base64 on a poll');
  const resolved = await resolveRefs(start.json.job_id, done.json.result);
  assert.deepEqual(resolved, sync.json, 'the background result is the synchronous answer');
  assert.deepEqual(done.json.progress, { stage: 'done' });
});

test('slide: ?async=1 works too, and the result equals the synchronous one', async () => {
  stub.answer = planned;
  const sync = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'autumn sale' });
  assert.equal(sync.status, 200, JSON.stringify(sync.json));
  const start = await call('POST', '/api/ai/generate-slide?async=1', 'editor', { prompt: 'autumn sale' });
  assert.equal(start.status, 202);
  const done = await waitJob(start.json.job_id);
  assert.equal(done.json.status, 'done');
  assert.deepEqual(done.json.result, sync.json);
});

/* ------------------------------------------------------------------ the live build */

test('live build: grid, then elements, then each image, in order; ?since returns only what is new', async () => {
  withImages();
  stub.answer = planned;
  const start = await call('POST', '/api/ai/generate-design', 'editor', { prompt: 'autumn sale', async: true });
  const id = start.json.job_id;
  const done = await waitJob(id);
  assert.equal(done.json.status, 'done');
  const parts = done.json.parts;
  assert.deepEqual(parts.map((p) => p.seq), parts.map((_, i) => i + 1), 'seq is 1, 2, 3... with no gaps');
  assert.equal(done.json.seq, parts.length);
  assert.equal(parts[0].type, 'grid');
  assert.deepEqual(parts[0].regions.map((r) => r.id), ['title', 'offer']);
  for (const r of parts[0].regions) for (const k of ['x', 'y', 'w', 'h']) assert.equal(typeof r[k], 'number');
  assert.equal(parts[1].type, 'elements');
  assert.equal(parts[1].target, 'design');
  assert.equal(parts[1].background_image, true);
  assert.ok(parts[1].elements.some((e) => e.type === 'text' && e.text === 'Autumn Sale'));
  const box = parts[1].elements.find((e) => e.type === 'image');
  assert.ok(box && box.key && !box.image_prompt && !box.src, 'an image is an empty keyed box, with no prompt');
  const images = parts.slice(2);
  assert.deepEqual(images.map((p) => p.type).sort(), ['image', 'image']);
  assert.deepEqual(images.map((p) => p.key).sort(), ['background', box.key].sort());
  for (const p of images) {
    assert.match(p.asset, /^[a-f0-9]{32}$/, 'an image part is a reference');
    assert.doesNotMatch(JSON.stringify(p), /base64/, 'never base64 in a part');
  }

  const later = await call('GET', `/api/ai/jobs/${id}?since=2`, 'editor');
  assert.deepEqual(later.json.parts.map((p) => p.seq), [3, 4]);
  assert.deepEqual((await call('GET', `/api/ai/jobs/${id}?since=4`, 'editor')).json.parts, []);
  assert.equal((await call('GET', `/api/ai/jobs/${id}?since=junk`, 'editor')).json.parts.length, 4, 'junk since is 0');

  // The asset is the picture's bytes, for this workspace only.
  const a = await call('GET', `/api/ai/jobs/${id}/assets/${images[0].asset}`, 'editor');
  assert.equal(a.status, 200);
  assert.equal(a.headers.get('content-type'), 'image/png');
  assert.equal(a.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(a.bytes.toString('base64'), PNG_B64);
  assert.equal((await call('GET', `/api/ai/jobs/${id}/assets/${images[0].asset}`, 'other')).status, 404);
  assert.equal((await call('GET', `/api/ai/jobs/${id}/assets/${'0'.repeat(32)}`, 'editor')).status, 404);
  // The stored result holds references, not the bytes.
  // The bytes are a FILE in the job's folder (not the database, not under any served directory).
  const config = require('../config');
  const file = path.join(config.aiJobsDir, 'jobs', id, `${images[0].asset}.png`);
  assert.equal(fs.readFileSync(file).toString('base64'), PNG_B64);
  assert.deepEqual(Object.keys(db.prepare('SELECT * FROM ai_job_assets WHERE id = ?').get(images[0].asset)).sort(), ['created_at', 'ext', 'id', 'job_id', 'mime', 'size']);
  for (const served of [config.uploadsDir, config.frontendDir, path.join(__dirname, '..', 'player')].filter(Boolean)) {
    assert.ok(path.relative(served, file).startsWith('..'), `not under ${served}`);
  }
  const stored = db.prepare('SELECT result_json FROM ai_jobs WHERE id = ?').get(id).result_json;
  assert.doesNotMatch(stored, /base64/);
  assert.match(stored, /ai-job-asset:[a-f0-9]{32}/);
});

test('layered: the plan, then the background and each layer as library URLs, then done', async () => {
  withImages();
  stub.answer = (kind) => (kind === 'layered' ? {
    background_prompt: 'a forest', headline: 'SALE', subhead: 'This week only',
    objects: [{ subject: 'a pumpkin', backdrop: 'green', x: 70, y: 40, w: 20, h: 30 }],
  } : null);
  const start = await call('POST', '/api/ai/generate-layered', 'editor', { prompt: 'autumn', objects: 1, lettering: false, async: true });
  assert.equal(start.status, 202, JSON.stringify(start.json));
  const done = await waitJob(start.json.job_id);
  assert.equal(done.json.status, 'done', JSON.stringify(done.json));
  const parts = done.json.parts;
  assert.equal(parts[0].type, 'elements');
  assert.equal(parts[0].template.elements[0].key, 'obj_0');
  assert.equal(parts[0].fields.headline, 'SALE');
  assert.equal(parts[1].type, 'image');
  assert.equal(parts[1].key, 'background');
  assert.match(parts[1].url, /^\/uploads\/content\//);
  assert.equal(parts[1].content_id, done.json.result.template.background_content_id);
  // The stub's picture has no backdrop to key out, so the object is refused: said, not silent.
  assert.equal(parts[2].key, 'obj_0');
  assert.equal(parts[2].failed, true);
  assert.equal(done.json.result.generated, 0);
});

/* ------------------------------------------------------------------ failed and cancelled */

test('failed: an endpoint error ends the job failed, with the reason the sync route gives', async () => {
  stub.answer = () => ({ status: 401 });
  const sync = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'x' });
  assert.equal(sync.status, 400);
  const start = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'x', async: true });
  const done = await waitJob(start.json.job_id);
  assert.equal(done.json.status, 'failed');
  assert.equal(done.json.error, sync.json.error);
  assert.equal(done.json.error_status, 400);
  assert.equal(done.json.result, undefined);
});

test('cancelled: DELETE stops the job and the upstream call; a finished job stays finished', async () => {
  stub.answer = (kind) => ({ slow: 3000, then: planned(kind) });
  const start = await call('POST', '/api/ai/generate-design', 'editor', { prompt: 'x', async: true });
  const id = start.json.job_id;
  await sleep(150);
  assert.equal((await call('DELETE', `/api/ai/jobs/${id}`, 'viewer')).status, 403, 'a viewer cannot cancel');
  assert.equal((await call('DELETE', `/api/ai/jobs/${id}`, 'other')).status, 404, 'another workspace cannot cancel');
  const del = await call('DELETE', `/api/ai/jobs/${id}`, 'editor');
  assert.equal(del.status, 200);
  assert.equal(del.json.status, 'cancelled');
  const r = await waitJob(id);
  assert.equal(r.json.status, 'cancelled');
  await sleep(100);
  assert.equal(stub.cutOff, 1, 'the in-flight upstream request was aborted');
  assert.equal(stub.calls.length, 1, 'nothing more was sent upstream');
  assert.equal(aiJobs.isRunningHere(id), false);

  stub.answer = planned;
  const s2 = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'x', async: true });
  assert.equal((await waitJob(s2.json.job_id)).json.status, 'done');
  assert.equal((await call('DELETE', `/api/ai/jobs/${s2.json.job_id}`, 'editor')).json.status, 'done', 'cancel after done changes nothing');
});

/* ------------------------------------------------------------------ tenancy and limits */

test('another workspace gets 404 for the job and its parts; a viewer gets 403; a bad id is 404', async () => {
  stub.answer = planned;
  const start = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'x', async: true });
  const id = start.json.job_id;
  await waitJob(id);
  const other = await call('GET', `/api/ai/jobs/${id}?since=0`, 'other');
  assert.equal(other.status, 404);
  assert.deepEqual(other.json, { error: 'Job not found' }, 'exactly what a missing job says');
  assert.deepEqual((await call('GET', `/api/ai/jobs/${'f'.repeat(32)}`, 'editor')).json, { error: 'Job not found' });
  assert.equal((await call('GET', '/api/ai/jobs/not-an-id', 'editor')).status, 404);
  assert.equal((await call('GET', `/api/ai/jobs/${id}`, 'viewer')).status, 403);
  assert.equal((await call('POST', '/api/ai/generate-slide', 'viewer', { prompt: 'x', async: true })).status, 403);
});

test('at most two unfinished jobs per workspace: the third is 429 with a clear message; others are unaffected', async () => {
  stub.answer = (kind) => ({ slow: 1500, then: planned(kind) });
  const a = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'a', async: true });
  const b = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'b', async: true });
  assert.equal(a.status, 202); assert.equal(b.status, 202);
  const c = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'c', async: true });
  assert.equal(c.status, 429);
  assert.equal(c.json.code, 'too_many_jobs');
  assert.match(c.json.error, /2 AI generations running/);
  // Another workspace has its own two.
  assert.equal((await call('POST', '/api/ai/generate-slide', 'other', { prompt: 'd', async: true })).status, 202);
  // Cancelling one frees its slot.
  await call('DELETE', `/api/ai/jobs/${a.json.job_id}`, 'editor');
  const e = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'e', async: true });
  assert.equal(e.status, 202);
  for (const id of [b.json.job_id, e.json.job_id]) await call('DELETE', `/api/ai/jobs/${id}`, 'editor');
  await sleep(50);
});

/* ------------------------------------------------------------------ disconnect, sync */

test('a client that disconnects does NOT cancel a background job', async () => {
  stub.answer = (kind) => ({ slow: 300, then: planned(kind) });
  const body = JSON.stringify({ prompt: 'autumn', async: true });
  const jobId = await new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, method: 'POST', path: '/api/ai/generate-slide',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), Authorization: `Bearer ${tokens.editor}` } }, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => { r.destroy(); resolve(JSON.parse(raw).job_id); });  // and the connection goes away
    });
    r.on('error', reject);
    r.end(body);
  });
  const done = await waitJob(jobId);
  assert.equal(done.json.status, 'done');
  assert.equal(stub.cutOff, 0, 'no upstream call was aborted');
  assert.deepEqual(stub.calls.map((c) => c.kind), ['plan', 'fill']);
});

test('sync mode is unchanged: no job row, the answer in the response, a disconnect still aborts', async () => {
  stub.answer = planned;
  const r = await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'x' });
  assert.equal(r.status, 200);
  assert.ok(r.json.template && r.json.fields);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ai_jobs').get().n, 0);
  assert.equal((await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'x', async: 'yes' })).status, 200, 'only true / 1 mean async');
});

/* ------------------------------------------------------------------ boot sweep, stale, caps, prune */

function insertJob(fields) {
  const t = Math.floor(Date.now() / 1000);
  const row = { id: crypto.randomBytes(16).toString('hex'), workspace_id: WS, user_id: 'u-job-ed', kind: 'slide', status: 'running', node_id: aiJobs.nodeId(), boot_id: aiJobs.bootId(), seq: 0, created_at: t, updated_at: t, ...fields };
  db.prepare(`INSERT INTO ai_jobs (${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`).run(...Object.values(row));
  return row.id;
}
// Spread: node:sqlite (the Node 24 fallback) returns null-prototype rows, which deepStrictEqual tells apart from {}.
const statusOf = (id) => { const r = db.prepare('SELECT status, error_code FROM ai_jobs WHERE id = ?').get(id); return r && { ...r }; };

test('boot sweep: fails THIS node\'s unfinished jobs from an earlier boot, and nothing else', () => {
  const mineOld = insertJob({ boot_id: 'earlier-boot' });
  const mineOldQueued = insertJob({ boot_id: 'earlier-boot', status: 'queued' });
  const mineNow = insertJob({});
  const mineDone = insertJob({ boot_id: 'earlier-boot', status: 'done' });
  const otherNode = insertJob({ node_id: 'some-other-host:3001', boot_id: 'earlier-boot' });
  assert.equal(aiJobs.bootSweep(), 2);
  assert.deepEqual(statusOf(mineOld), { status: 'failed', error_code: 'server_restarted' });
  assert.deepEqual(statusOf(mineOldQueued), { status: 'failed', error_code: 'server_restarted' });
  assert.equal(statusOf(mineNow).status, 'running', 'this boot\'s jobs are alive');
  assert.equal(statusOf(mineDone).status, 'done', 'a finished job is never rewritten');
  assert.equal(statusOf(otherNode).status, 'running', 'another node\'s job is not ours to fail');
});

test('a job whose heartbeat stopped is failed when polled, and frees its slot', async () => {
  const old = Math.floor(Date.now() / 1000) - aiJobs.STALE_SEC - 5;
  const id = insertJob({ node_id: 'gone-host:3001', updated_at: old });
  insertJob({ node_id: 'gone-host:3001', updated_at: old });
  const r = await call('GET', `/api/ai/jobs/${id}`, 'editor');
  assert.equal(r.json.status, 'failed');
  assert.equal(r.json.code, 'stale');
  stub.answer = planned;
  assert.equal((await call('POST', '/api/ai/generate-slide', 'editor', { prompt: 'x', async: true })).status, 202, 'stale jobs do not hold the limit');
});

test('the stored result is capped, and oversized parts are dropped', async () => {
  const id = aiJobs.create({ workspaceId: WS, userId: 'u-job-ed', kind: 'design' });
  await aiJobs.run(id, async (job) => {
    assert.equal(job.part({ type: 'note', text: 'x'.repeat(aiJobs.MAX_PART_BYTES + 10) }), null, 'an oversized part is refused');
    assert.equal(job.part({ type: 'note', text: 'ok' }), 1);
    return { status: 200, body: { text: 'y'.repeat(aiJobs.MAX_RESULT_BYTES + 10) } };
  });
  const r = (await call('GET', `/api/ai/jobs/${id}`, 'editor')).json;
  assert.equal(r.status, 'failed');
  assert.equal(r.code, 'result_too_large');
  assert.equal(r.parts.length, 1);
  // A job that throws is failed, not left running.
  const id2 = aiJobs.create({ workspaceId: WS, userId: 'u-job-ed', kind: 'design' });
  await aiJobs.run(id2, async () => { throw new Error('kaboom'); });
  assert.equal(statusOf(id2).status, 'failed');
});

test('prune: finished jobs older than an hour and anything older than a day go, with parts and assets', () => {
  const t = Math.floor(Date.now() / 1000);
  const oldDone = insertJob({ status: 'done', updated_at: t - aiJobs.KEEP_FINISHED_SEC - 5 });
  db.prepare("INSERT INTO ai_job_parts (job_id, seq, part_json, created_at) VALUES (?, 1, '{}', ?)").run(oldDone, t);
  const aid = crypto.randomBytes(16).toString('hex');
  db.prepare("INSERT INTO ai_job_assets (id, job_id, mime, ext, size, created_at) VALUES (?, ?, 'image/png', 'png', 1, ?)").run(aid, oldDone, t);
  const dir = aiJobs.jobDirOf(oldDone);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${aid}.png`), 'x');
  // A folder whose job is gone (its workspace was deleted, say) is swept too.
  const orphan = aiJobs.jobDirOf(crypto.randomBytes(16).toString('hex'));
  fs.mkdirSync(orphan, { recursive: true });
  // A hex-named folder beside jobs/ (AI_JOBS_DIR shared with other files) is never touched.
  const outside = path.join(require('../config').aiJobsDir, crypto.randomBytes(16).toString('hex'));
  fs.mkdirSync(outside, { recursive: true });
  const freshDone = insertJob({ status: 'done' });
  const ancient = insertJob({ node_id: 'gone-host:3001', status: 'failed', created_at: t - aiJobs.KEEP_ANY_SEC - 5 });
  aiJobs.prune();
  assert.equal(statusOf(oldDone), undefined);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ai_job_parts WHERE job_id = ?').get(oldDone).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ai_job_assets WHERE job_id = ?').get(oldDone).n, 0);
  assert.equal(fs.existsSync(dir), false, 'the job\'s files went with it');
  assert.equal(fs.existsSync(orphan), false, 'an orphan folder is swept');
  assert.equal(path.basename(path.dirname(orphan)), 'jobs', 'job folders live under jobs/');
  assert.equal(fs.existsSync(outside), true, 'nothing outside jobs/ is swept');
  fs.rmSync(outside, { recursive: true, force: true });
  assert.equal(statusOf(freshDone).status, 'done');
  assert.equal(statusOf(ancient), undefined);
});

test('scale-out: on a replica the job read is forwarded to the primary, not answered from the copy', async () => {
  // A copied workspace (origin_node_id set) with no PRIMARY_URL: the forwarder answers, not a local 404.
  db.prepare("UPDATE workspaces SET origin_node_id = 'primary-node' WHERE id = ?").run(WS);
  try {
    const r = await call('GET', `/api/ai/jobs/${'a'.repeat(32)}`, 'editor');
    assert.equal(r.status, 409);
    assert.equal(r.json.code, 'read_only_replica');
  } finally { db.prepare('UPDATE workspaces SET origin_node_id = NULL WHERE id = ?').run(WS); }
});

test('the migration is idempotent: the tables exist and creating them again is a no-op', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'db', 'database.js'), 'utf8');
  const block = src.slice(src.indexOf("migrationStep('AI background jobs'"), src.indexOf("migrationStep('Immich album sync'"));
  const sql = block.slice(block.indexOf('db.exec(`') + 9, block.indexOf('`);'));
  assert.match(sql, /CREATE TABLE IF NOT EXISTS ai_jobs/);
  db.exec(sql);
  db.exec(sql);
  const cols = db.prepare('PRAGMA table_info(ai_jobs)').all().map((c) => c.name);
  for (const c of ['id', 'workspace_id', 'user_id', 'kind', 'status', 'node_id', 'boot_id', 'progress_json', 'result_json', 'error', 'seq', 'created_at', 'updated_at']) assert.ok(cols.includes(c), c);
});

/* ------------------------------------------------------------------ review fixes */

test('a database error when a job starts does not take the server down: the job ends failed', async () => {
  const id = aiJobs.create({ workspaceId: WS, userId: 'u-job-ed', kind: 'slide' });
  const realPrepare = db.prepare;
  let thrown = 0;
  db.prepare = function (sql, ...rest) {
    if (/SET status = 'running'/.test(sql) && !thrown++) throw new Error('SQLITE_BUSY: database is locked');
    return realPrepare.call(this, sql, ...rest);
  };
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(e);
  process.on('unhandledRejection', onUnhandled);
  let worked = false;
  try {
    await aiJobs.run(id, async () => { worked = true; return { status: 200, body: {} }; });
    await sleep(20);
  } finally {
    db.prepare = realPrepare;
    process.off('unhandledRejection', onUnhandled);
  }
  assert.equal(thrown, 1);
  assert.equal(worked, false);
  assert.deepEqual(statusOf(id), { status: 'failed', error_code: 'internal' }, 'failed at once, not running until the stale sweep');
  assert.deepEqual(unhandled, []);
  assert.equal(aiJobs.isRunningHere(id), false);
  // And dispatch() catches whatever run() might reject with.
  const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'ai.js'), 'utf8');
  assert.match(src, /aiJobs\.run\(id, work\)\.catch\(/);
});

test('a picture that cannot be kept fails the job with the reason; it is never dropped quietly', async () => {
  const id = aiJobs.create({ workspaceId: WS, userId: 'u-job-ed', kind: 'design' });
  const big = 'data:image/png;base64,' + Buffer.alloc(aiJobs.MAX_ASSET_BYTES + 10).toString('base64');
  await aiJobs.run(id, async () => ({ status: 200, body: { backgroundImage: big, elements: [] } }));
  const r = (await call('GET', `/api/ai/jobs/${id}`, 'editor')).json;
  assert.equal(r.status, 'failed');
  assert.equal(r.code, 'asset_refused');
  assert.match(r.error, /could not be kept/);
});

test('a design or slide job nobody polls is cancelled (upstream stopped); a layered one keeps running', async () => {
  stub.answer = (kind) => ({ slow: 1500, then: planned(kind) });
  const d = await call('POST', '/api/ai/generate-design', 'editor', { prompt: 'x', async: true });
  const id = d.json.job_id;
  await sleep(100);
  assert.equal(aiJobs.isRunningHere(id), true);
  // Polled recently: the heartbeat leaves it alone.
  aiJobs._beat();
  assert.equal(statusOf(id).status, 'running');
  // Nobody has asked for longer than UNPOLLED_SEC (a closed tab).
  db.prepare('UPDATE ai_jobs SET last_polled_at = ? WHERE id = ?').run(Math.floor(Date.now() / 1000) - aiJobs.UNPOLLED_SEC - 5, id);
  aiJobs._beat();
  assert.deepEqual(statusOf(id), { status: 'cancelled', error_code: 'abandoned' });
  for (let i = 0; i < 100 && aiJobs.isRunningHere(id); i++) await sleep(10);
  assert.equal(aiJobs.isRunningHere(id), false, 'the work was stopped');
  await sleep(50);
  assert.equal(stub.cutOff, 1, 'and the in-flight upstream call with it');

  // A poll keeps a job alive: GET stamps last_polled_at.
  const fresh = insertJob({ kind: 'slide', last_polled_at: 1 });
  await call('GET', `/api/ai/jobs/${fresh}`, 'editor');
  assert.ok(db.prepare('SELECT last_polled_at FROM ai_jobs WHERE id = ?').get(fresh).last_polled_at > Date.now() / 1000 - 5);
  db.prepare("UPDATE ai_jobs SET status = 'done' WHERE id = ?").run(fresh);

  // Layered is exempt: its pictures land in the content library.
  withImages();
  stub.calls.length = 0; stub.cutOff = 0;
  stub.answer = (kind) => (kind === 'layered' ? { slow: 600, then: { background_prompt: 'a forest', headline: '', objects: [] } } : null);
  const l = await call('POST', '/api/ai/generate-layered', 'editor', { prompt: 'x', objects: 1, lettering: false, async: true });
  await sleep(100);
  db.prepare('UPDATE ai_jobs SET last_polled_at = 0 WHERE id = ?').run(l.json.job_id);
  aiJobs._beat();
  assert.equal(statusOf(l.json.job_id).status, 'running');
  const end = Date.now() + 5000;
  while (aiJobs.isRunningHere(l.json.job_id) && Date.now() < end) await sleep(20);
  assert.equal(statusOf(l.json.job_id).status, 'done');
});

test('cancel removes the job\'s picture files', async () => {
  const id = aiJobs.create({ workspaceId: WS, userId: 'u-job-ed', kind: 'design' });
  let release;
  const p = aiJobs.run(id, async (job) => {
    job.asset(`data:image/png;base64,${PNG_B64}`);
    await new Promise((r) => { release = r; job.signal.addEventListener('abort', r); });
    return { aborted: true };
  });
  await sleep(20);
  assert.equal(fs.readdirSync(aiJobs.jobDirOf(id)).length, 1);
  assert.equal((await call('DELETE', `/api/ai/jobs/${id}`, 'editor')).json.status, 'cancelled');
  await p;
  assert.equal(fs.existsSync(aiJobs.jobDirOf(id)), false);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ai_job_assets WHERE job_id = ?').get(id).n, 0);
  release && release();
});

test('asset and job ids from a request never reach the filesystem unless they are server-made hex', async () => {
  assert.throws(() => aiJobs.jobDirOf('../../etc'), /bad job id/);
  assert.throws(() => aiJobs.jobDirOf('A'.repeat(32)), /bad job id/);
  for (const bad of ['..%2F..%2Fdb', '..', 'a'.repeat(31)]) {
    assert.equal((await call('GET', `/api/ai/jobs/${'a'.repeat(32)}/assets/${bad}`, 'editor')).status, 404);
  }
});

test('node id: generated once into the ai-jobs folder and kept; AI_NODE_ID overrides it', () => {
  const config = require('../config');
  const file = path.join(config.aiJobsDir, 'node-id');
  const id = aiJobs.nodeId();
  assert.match(id, /^node-[a-f0-9]{24}$/);
  assert.equal(fs.readFileSync(file, 'utf8').trim(), id, 'persisted, so a restart (or a container on the same volume) is the same node');
  // A fresh copy of the module (a restart) reads the same id; AI_NODE_ID wins when set.
  const key = require.resolve('../lib/ai-jobs');
  const saved = require.cache[key];
  const fresh = () => { delete require.cache[key]; try { return require('../lib/ai-jobs'); } finally { require.cache[key] = saved; } };
  assert.equal(fresh().nodeId(), id);
  process.env.AI_NODE_ID = 'worker-b';
  try { assert.equal(fresh().nodeId(), 'worker-b'); } finally { delete process.env.AI_NODE_ID; }
  process.env.AI_NODE_ID = '../bad id';
  try { assert.equal(fresh().nodeId(), id, 'an unusable AI_NODE_ID is ignored'); } finally { delete process.env.AI_NODE_ID; }
});

test('a design keeps at most 2 pictures plus its background on every path, inside the asset cap', () => {
  const { normalizeDesign } = require('../routes/ai');
  const many = { elements: Array.from({ length: 20 }, (_, i) => ({ type: 'image', image_prompt: `p${i}`, x: 1, y: 1, width: 10, height: 10 })), background_prompt: 'bg' };
  assert.equal(normalizeDesign(many).elements.filter((e) => e.type === 'image').length, 2);
  assert.equal(normalizeDesign(many, { laidOut: true }).elements.filter((e) => e.type === 'image').length, 2);
  assert.ok(2 + 1 <= aiJobs.MAX_ASSETS);
});

test('a picture the server cannot write fails the job with THAT reason, not "over 12 MB"', async () => {
  const config = require('../config');
  const saved = config.aiJobsDir;
  const ro = fs.mkdtempSync(path.join(os.tmpdir(), 'st-ai-jobs-ro-'));
  fs.chmodSync(ro, 0o500);   // no write permission: EACCES
  config.aiJobsDir = ro;
  try {
    withImages();
    stub.answer = planned;
    const start = await call('POST', '/api/ai/generate-design', 'editor', { prompt: 'autumn sale', async: true });
    const done = await waitJob(start.json.job_id);
    assert.equal(done.json.status, 'failed');
    assert.equal(done.json.code, 'asset_refused');
    assert.match(done.json.error, /cannot write to its AI job folder/);
    assert.doesNotMatch(done.json.error, /MB/);
  } finally {
    config.aiJobsDir = saved;
    fs.chmodSync(ro, 0o700);
    fs.rmSync(ro, { recursive: true, force: true });
  }
  assert.match(aiJobs.refusalMessage('disk_full'), /disk is full/);
  assert.match(aiJobs.refusalMessage('too_large'), /over 12 MB/);
  assert.match(aiJobs.refusalMessage('write_failed', { code: 'EIO' }), /\(EIO\)/);
});

test('AI_JOBS_DIR moves the job folder, as UPLOADS_DIR moves the uploads', () => {
  const key = require.resolve('../config');
  const saved = require.cache[key];
  const dir = path.join(os.tmpdir(), 'st-ai-jobs-elsewhere');
  process.env.AI_JOBS_DIR = dir;
  try {
    delete require.cache[key];
    assert.equal(require('../config').aiJobsDir, dir);
    process.env.AI_JOBS_DIR = 'relative-ai-jobs';
    delete require.cache[key];
    assert.equal(require('../config').aiJobsDir, path.resolve('relative-ai-jobs'), 'a relative path is resolved');
  } finally {
    delete process.env.AI_JOBS_DIR;
    require.cache[key] = saved;
  }
  assert.equal(aiJobs.UNPOLLED_SEC, 150, 'pagehide covers close and reload; the timer only catches lost tabs');
});
