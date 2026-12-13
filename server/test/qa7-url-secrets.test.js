'use strict';

/*
 * QA pass 7 verify7-6: a key, token or password carried in a data source's URL (query, fragment or
 * user:pass@) is removed by the export scrub, the source is flagged credentials_removed, and the
 * import asks for the credentials again. Harmless query parameters stay, and nothing the scrub
 * removed before is kept now. Replication scrubs URLs of data sources only: a widget's address is
 * opened by the screen, and a replica serving it must keep it working.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

if (!process.env.DATA_DIR) process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'st-qa7url-'));
const replication = require('../lib/mesh/replication');
const { scrubJson, scrubUrl, scrubRow } = replication;
const scrub = (cfg) => JSON.parse(scrubJson(JSON.stringify(cfg), { urls: true }));

test('verify7-6: secret query parameters lose their value; harmless ones stay', () => {
  assert.equal(scrubUrl('https://example.com/o.json?api_key=SECRET_QS_000'), 'https://example.com/o.json?api_key=');
  assert.equal(scrubUrl('https://example.com/o.json?city=London&APIKEY=abc&Token=t'), 'https://example.com/o.json?city=London&APIKEY=&Token=');
  for (const name of ['key', 'access_token', 'secret', 'password', 'sig', 'signature', 'auth', 'client_secret', 'x-api-key', 'auth_token']) {
    assert.equal(scrubUrl(`https://h.example/p?${name}=v1&q=2`), `https://h.example/p?${name}=&q=2`, name);
  }
  const plain = 'https://example.com/weather.json?city=London';
  assert.equal(scrubUrl(plain), plain, 'a harmless query is left exactly as it was');
  assert.equal(scrubUrl('not a url ?api_key=1'), 'not a url ?api_key=1');
  assert.equal(scrubUrl('https://example.com/o.json?api_key='), 'https://example.com/o.json?api_key=', 'already empty: nothing to remove');
});

test('verify7-6: a token in the fragment and user:pass@ are removed', () => {
  assert.equal(scrubUrl('https://app.example/cb#access_token=SECRET_FRAG&state=1'), 'https://app.example/cb#access_token=&state=1');
  assert.equal(scrubUrl('https://app.example/#/board?token=SECRET_R&view=2'), 'https://app.example/#/board?token=&view=2');
  assert.equal(scrubUrl('https://app.example/#section-2'), 'https://app.example/#section-2');
  assert.equal(scrubUrl('https://admin:SECRET_PW@feeds.example/menu.csv'), 'https://feeds.example/menu.csv');
  assert.equal(scrubUrl('wss://u:p@live.example/feed'), 'wss://live.example/feed');
});

test('verify7-6: scrubJson with urls flags the config as changed and keeps every existing removal', () => {
  const cfg = { url: 'https://example.com/o.json?api_key=SECRET_QS_000&city=London', auth_type: 'none', api_key: 'k', nested: { feed: 'https://a:b@x.example/f', token: 't' }, list: ['https://x.example/?sig=abc', 'plain'] };
  const out = scrub(cfg);
  assert.deepEqual(out, { url: 'https://example.com/o.json?api_key=&city=London', auth_type: 'none', nested: { feed: 'https://x.example/f' }, list: ['https://x.example/?sig=', 'plain'] });
  assert.ok(!JSON.stringify(out).includes('SECRET'));
  // A harmless config is returned unchanged (same string), so it is not flagged.
  const fine = JSON.stringify({ url: 'https://example.com/weather.json?city=London', auth_type: 'none' });
  assert.equal(scrubJson(fine, { urls: true }), fine);
  // Without urls (every other JSON column) the URL stays, and key-name removal is as before.
  assert.deepEqual(JSON.parse(scrubJson(JSON.stringify(cfg))), { url: cfg.url, auth_type: 'none', nested: { feed: cfg.nested.feed }, list: cfg.list });
  // Scrubbing the scrubbed config again changes nothing (an exported file imports as it is).
  const once = scrubJson(JSON.stringify(cfg), { urls: true });
  assert.equal(scrubJson(once, { urls: true }), once);
  assert.deepEqual(replication.blankedUrlSecrets(JSON.parse(once)), ['url'], 'the import sees where the key was taken out');
});

test('verify7-6: replication scrubs data source URLs, never a widget address the screen opens', () => {
  const ds = scrubRow({ id: 'd', config: JSON.stringify({ url: 'https://example.com/o.json?api_key=S' }) }, 'data_sources');
  assert.equal(JSON.parse(ds.config).url, 'https://example.com/o.json?api_key=');
  const widgetUrl = 'https://grafana.example/d/abc?orgId=1&auth_token=KIOSK';
  const w = scrubRow({ id: 'w', config: JSON.stringify({ url: widgetUrl }) }, 'widgets');
  assert.equal(JSON.parse(w.config).url, widgetUrl);
});

test('verify7-6: the complete export redacts data source URLs the same way', () => {
  const { redactRow } = require('../lib/trust/export');
  const row = redactRow({ id: 'd', config: JSON.stringify({ url: 'https://u:p@example.com/o.json?token=S&city=London' }) }, 'data_sources');
  assert.equal(JSON.parse(row.config).url, 'https://example.com/o.json?token=&city=London');
  const { dataSourceNeedsSecret } = require('../lib/trust/import-restore');
  assert.deepEqual(dataSourceNeedsSecret({ type: 'rest', config: row.config }), { needs: true, fields: ['url'] });
  assert.equal(dataSourceNeedsSecret({ type: 'rest', config: JSON.stringify({ url: 'https://example.com/o.json?city=London', auth_type: 'none' }) }).needs, false);
});
