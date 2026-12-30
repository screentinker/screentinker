'use strict';

/*
 * Every address an AI provider sends the server to is vetted when it is used, not only the one that was
 * typed: the image URL in a provider's answer, a redirect, and an endpoint that was saved before the
 * checks existed. Hosted mode, with loopback stubs: A is the provider (allowed by exact host, as an
 * operator allows one LAN host), B stands for anything else on the private network.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-ai-hops-'));
process.env.NODE_ENV = 'test';
for (const k of ['SELF_HOSTED', 'OUTBOUND_ALLOW_HOSTS', 'OUTBOUND_ALLOW_PRIVATE']) delete process.env[k];

const { guardedFetch, selfHostedFetch } = require('../lib/ai-fetch');
const { generateImage } = require('../lib/image-gen');

let answer, a, b;
const hits = [];
const stub = (fn) => new Promise((r) => { const s = http.createServer(fn); s.listen(0, '127.0.0.1', () => r(s)); });
before(async () => {
  a = await stub((req, res) => { req.resume(); req.on('end', () => answer(req, res)); });
  b = await stub((req, res) => { hits.push(req.url); res.end('internal'); });
});
after(() => { a.close(); b.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });
const A = () => `http://127.0.0.1:${a.address().port}`;
const inward = () => [`http://localhost:${b.address().port}/x`, `http://[::1]:${b.address().port}/x`, `http://10.0.0.1:${b.address().port}/x`];

test('the image address a provider returns is vetted like the one that was typed', async () => {
  const picture = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');
  const ask = () => generateImage({ provider: 'openai', baseUrl: A() + '/v1', apiKey: 'k', model: 'gpt-image-1', prompt: 'x', privateHosts: ['127.0.0.1'], timeoutMs: 8000 });
  for (const url of inward()) {
    answer = (_req, res) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ data: [{ url }] })); };
    await assert.rejects(ask(), /not allowed/, url);
  }
  assert.deepEqual(hits, [], 'nothing else on the network was asked');
  answer = (_req, res) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ data: [{ b64_json: picture }] })); };
  assert.ok(await ask(), 'the provider itself still works');
});

test('a redirect is answered as a redirect and never followed', async () => {
  for (const code of [301, 302, 307, 308]) {
    answer = (_req, res) => { res.writeHead(code, { Location: inward()[0] }); res.end(); };
    const r = await guardedFetch(A() + '/v1/models', { privateHosts: ['127.0.0.1'] });
    assert.equal(r.status, code);
    assert.equal(r.ok, false);
  }
  assert.deepEqual(hits, []);
});

test('an allowed host is that host only', async () => {
  for (const url of inward()) await assert.rejects(guardedFetch(url, { privateHosts: ['127.0.0.1'] }), /not allowed/, url);
  assert.deepEqual(hits, []);
});

test('self-hosted reaches the LAN by design, and still speaks only http and https', async () => {
  answer = (_req, res) => res.end('{}');
  assert.equal((await selfHostedFetch(A() + '/v1/models')).status, 200);
  for (const u of ['file:///etc/hostname', 'ftp://127.0.0.1/x', 'data:text/plain,x']) await assert.rejects(async () => selfHostedFetch(u), u);
});
