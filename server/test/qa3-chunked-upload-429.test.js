'use strict';

/*
 * QA pass 3, gaps-7: a dashboard upload of more than about 1.2 GB on a fast link failed with
 * "Too many requests". The uploader sent 1 MiB chunks, the per-IP chunk limiter allowed 1200 a
 * minute, and the client threw on the first 429.
 *
 * Now: big files get bigger chunks (upload-session chunkSizeFor), the default budget covers a
 * gigabit LAN, and the client waits out a 429 (Retry-After) and resends the same chunk. These run
 * the REAL frontend module against a fake server that applies the real limiter arithmetic, on a
 * fake clock, so a 2.2 GB upload is simulated in milliseconds.
 */

const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-qa3chunk-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';
delete process.env.RATE_LIMIT_UPLOAD_CHUNKS;

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const uploadSession = require('../lib/upload-session');
const config = require('../config');
const { DEFAULT_IDENTITY_MAX } = require('../lib/backstop-limit');

const MOD = path.join(__dirname, '..', '..', 'frontend', 'js', 'lib', 'chunked-upload.js');
const SIZE = 2200014281;               // the size QA used
const GIGABIT_BYTES_PER_MS = 117e6 / 1000;

function fakeFile(size) {
  return { name: 'big.mp4', size, lastModified: 1, slice: (a, b) => ({ length: b - a }) };
}

/** A fake server: one session, a fixed-window per-minute chunk limit, a fake clock. */
function fakeServer({ chunkSize, limit }) {
  const state = { now: 0, offset: 0, windowStart: 0, inWindow: 0, rejected: 0, patches: 0, sentOffsets: [] };
  const res = (status, body, headers = {}) => ({
    ok: status >= 200 && status < 300, status,
    headers: { get: (k) => headers[k] ?? null },
    json: async () => body, arrayBuffer: async () => new ArrayBuffer(0),
  });
  global.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  global.fetch = async (url, opts = {}) => {
    const method = opts.method || 'GET';
    if (method === 'POST' && url === '/api/content/uploads') {
      return res(201, { id: 's1', offset: 0, chunk_size: chunkSize, declared_size: SIZE });
    }
    if (method === 'PATCH') {
      if (state.now - state.windowStart >= 60000) { state.windowStart = state.now; state.inWindow = 0; }
      state.inWindow++;
      if (state.inWindow > limit) {
        state.rejected++;
        const secs = Math.max(1, Math.ceil((state.windowStart + 60000 - state.now) / 1000));
        return res(429, { error: 'Too many requests, try again later' }, { 'Retry-After': String(secs) });
      }
      const at = Number(opts.headers['Upload-Offset']);
      state.sentOffsets.push(at);
      if (at !== state.offset) return res(409, { offset: state.offset });
      state.patches++;
      state.offset += opts.body.length;
      state.now += opts.body.length / GIGABIT_BYTES_PER_MS;   // the link is as fast as gigabit
      return res(200, { offset: state.offset, complete: state.offset === SIZE });
    }
    if (method === 'POST' && url.endsWith('/finalize')) {
      return state.offset === SIZE ? res(201, { id: 'c1' }) : res(409, { error: 'incomplete', offset: state.offset });
    }
    throw new Error('unexpected ' + method + ' ' + url);
  };
  const sleep = async (ms) => { state.now += ms; };
  return { state, sleep };
}

async function load() {
  return import(`${pathToFileURL(MOD).href}?case=${Math.random()}`);
}

test('gaps-7: the server sizes chunks so a 2.2 GB upload on gigabit fits the default budget', () => {
  const chunk = uploadSession.chunkSizeFor(SIZE);
  assert.ok(chunk <= uploadSession.MAX_CHUNK_BYTES);
  assert.equal(uploadSession.chunkSizeFor(10 * 1024 * 1024), uploadSession.CHUNK_SIZE, 'small files keep 1 MiB');
  const perMinute = (GIGABIT_BYTES_PER_MS * 60000) / chunk;
  assert.ok(perMinute <= config.rateLimitUploadChunks,
    `${Math.round(perMinute)} chunks/min at gigabit exceeds RATE_LIMIT_UPLOAD_CHUNKS ${config.rateLimitUploadChunks}`);
  assert.ok(config.rateLimitUploadChunks < DEFAULT_IDENTITY_MAX, 'and the chunk budget stays under the backstop');
});

test('gaps-7: a fast 2.2 GB upload with the server chunk size completes with no 429', async () => {
  const { uploadFileResumable } = await load();
  const { state, sleep } = fakeServer({ chunkSize: uploadSession.chunkSizeFor(SIZE), limit: config.rateLimitUploadChunks });
  const out = await uploadFileResumable(fakeFile(SIZE), { sleep });
  assert.deepEqual(out, { id: 'c1' });
  assert.equal(state.offset, SIZE);
  assert.equal(state.rejected, 0);
});

test('gaps-7: with the old 1 MiB / 1200 budget the client waits out each 429 and resends the same chunk', async () => {
  const { uploadFileResumable } = await load();
  const { state, sleep } = fakeServer({ chunkSize: 1024 * 1024, limit: 1200 });
  const out = await uploadFileResumable(fakeFile(SIZE), { sleep });
  assert.deepEqual(out, { id: 'c1' }, 'the upload finishes instead of failing at ~1.2 GB');
  assert.ok(state.rejected >= 1, 'the fake limiter did refuse some chunks');
  assert.equal(state.offset, SIZE);
  // Every offset was sent in order, with no gaps or skips (a 429 never advanced it).
  const accepted = new Set(state.sentOffsets);
  assert.equal(accepted.size, state.patches, 'each chunk offset is accepted exactly once');
});

test('gaps-7: Retry-After in seconds or as a date is honoured, with backoff when absent', async () => {
  const { _retryAfterMs } = await load();
  const h = (v) => ({ headers: { get: () => v } });
  assert.equal(_retryAfterMs(h('7'), 0), 7000);
  assert.equal(_retryAfterMs(h('600'), 0), 60000, 'capped at a minute');
  const d = _retryAfterMs(h(new Date(Date.now() + 5000).toUTCString()), 0);
  assert.ok(d > 3000 && d <= 5000, String(d));
  assert.equal(_retryAfterMs(h(null), 0), 1000);
  assert.equal(_retryAfterMs(h(null), 3), 8000);
});
