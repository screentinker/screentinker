'use strict';

/*
 * A first-party test server (alpha.screentinker.com) must stay out of search results, and nothing
 * else may change: production, a customer's self-hosted server, a custom domain, localhost. The
 * decision comes from server config (APP_URL, SEO_NOINDEX), never from the request's Host header.
 * Also: the /compare/ hub and /llms-full.txt are served, and llms-full is built from the pages.
 */
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { policy } = require('../lib/seo-indexing');
const { startServer } = require('./helpers/web-player-e2e');

describe('the indexing policy, from config alone', () => {
  test('production, www, customers and development stay indexable', () => {
    for (const appUrl of ['https://screentinker.com', 'https://screentinker.com/', 'https://www.screentinker.com',
      'https://signage.example.com', 'http://localhost:3001', 'http://192.168.1.50:3001', 'https://10.0.0.5', '', undefined,
      'not a url', 'https://evilscreentinker.com', 'https://screentinker.com.example.net', 'https://alpha.screentinker.com.evil.test']) {
      assert.equal(policy({ appUrl }).noindex, false, String(appUrl));
    }
  });
  test('a screentinker.com subdomain other than www is noindexed', () => {
    for (const appUrl of ['https://alpha.screentinker.com', 'https://ALPHA.screentinker.com/', 'https://staging.screentinker.com:8443']) {
      assert.equal(policy({ appUrl }).noindex, true, appUrl);
    }
  });
  test('SEO_NOINDEX forces it either way', () => {
    assert.equal(policy({ appUrl: 'https://signage.example.com', seoNoindex: '1' }).noindex, true);
    assert.equal(policy({ appUrl: 'https://signage.example.com', seoNoindex: 'TRUE' }).noindex, true);
    assert.equal(policy({ appUrl: 'https://alpha.screentinker.com', seoNoindex: '0' }).noindex, false);
    assert.equal(policy({ appUrl: 'https://alpha.screentinker.com', seoNoindex: 'maybe' }).noindex, true, 'an unknown value is ignored');
  });
});

function getter(port) {
  return (path, { host = '127.0.0.1' } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method: 'GET', headers: { Host: host } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, robots: res.headers['x-robots-tag'], type: res.headers['content-type'], body }));
    });
    req.on('error', reject); req.end();
  });
}

describe('alpha: every response is noindex', () => {
  let srv, get;
  before(async () => { srv = await startServer('seo-alpha', { APP_URL: 'https://alpha.screentinker.com', SELF_HOSTED: 'false' }); get = getter(new URL(srv.base).port); });
  after(() => { if (srv) srv.stop(); });

  test('pages, legal, the API, the app and the player all say noindex, nofollow', async () => {
    for (const p of ['/', '/pricing', '/guides/', '/guides/what-is-digital-signage.html', '/compare/', '/legal/terms.html',
      '/api/subscription/plans', '/app', '/player', '/llms.txt', '/robots.txt']) {
      const r = await get(p);
      assert.match(String(r.robots), /noindex/, `${p} (${r.status}) has no noindex`);
    }
  });
  test('a spoofed Host header does not turn indexing back on', async () => {
    assert.match(String((await get('/guides/', { host: 'screentinker.com' })).robots), /noindex/);
  });
  test('robots.txt stays readable (a crawler must fetch a page to see noindex); the sitemap is withdrawn', async () => {
    assert.equal((await get('/robots.txt')).status, 200);
    assert.equal((await get('/sitemap.xml')).status, 404);
  });
});

describe('production: pages indexable, new pages served', () => {
  let srv, get;
  before(async () => { srv = await startServer('seo-prod', { APP_URL: 'https://screentinker.com', SELF_HOSTED: 'false' }); get = getter(new URL(srv.base).port); });
  after(() => { if (srv) srv.stop(); });

  test('pages carry no robots header, whatever Host says', async () => {
    for (const host of ['127.0.0.1', 'alpha.screentinker.com', 'evil.example']) {
      const r = await get('/guides/what-is-digital-signage.html', { host });
      assert.equal(r.status, 200);
      assert.equal(r.robots, undefined, host);
    }
    assert.equal((await get('/sitemap.xml')).status, 200);
  });
  test('the /compare/ hub is a page with a Markdown twin', async () => {
    const r = await get('/compare/');
    assert.equal(r.status, 200);
    assert.match(r.body, /<h1>Compare digital signage software<\/h1>/);
    assert.equal(r.robots, undefined);
    assert.equal((await get('/compare')).status, 301, '/compare redirects to the hub');
    const md = await get('/compare/index.md');
    assert.equal(md.status, 200);
    assert.match(md.type, /text\/markdown/);
  });
  test('the machine-readable data named in llms.txt is served as JSON', async () => {
    for (const p of ['/data/feature-matrix.json', '/data/competitor-pricing.json']) {
      const r = await get(p);
      assert.equal(r.status, 200, p);
      assert.match(r.type, /json/, p);
      assert.doesNotThrow(() => JSON.parse(r.body), p);
    }
  });
  test('/llms-full.txt is built from the pages, with plan figures filled in', async () => {
    const r = await get('/llms-full.txt');
    assert.equal(r.status, 200);
    assert.match(r.type, /text\/plain/);
    assert.equal(r.robots, 'noindex');
    assert.ok(!r.body.includes('{{'), 'an unfilled token reached the digest');
    for (const page of ['/pricing', '/guides/self-hosted-digital-signage.html', '/compare/screentinker-vs-anthias-vs-xibo.html', '/guides/reuse-yodeck-raspberry-pi.html']) {
      assert.ok(r.body.includes(`Source: https://screentinker.com${page}\n`), `${page} is missing from llms-full.txt`);
    }
    assert.ok(r.body.length > 20000, 'the digest has the pages in it');
  });
});

describe('a customer on their own domain: unchanged', () => {
  let srv, get;
  before(async () => { srv = await startServer('seo-custom', { APP_URL: 'https://signage.example.com', SELF_HOSTED: 'true' }); get = getter(new URL(srv.base).port); });
  after(() => { if (srv) srv.stop(); });

  test('no noindex added, the sitemap still served', async () => {
    const r = await get('/guides/what-is-digital-signage.html', { host: 'signage.example.com' });
    assert.equal(r.status, 200);
    assert.equal(r.robots, undefined);
    assert.equal((await get('/sitemap.xml')).status, 200);
    assert.equal((await get('/api/subscription/plans')).robots, undefined);
  });
});
