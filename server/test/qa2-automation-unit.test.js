'use strict';

/*
 * QA pass 2, automation: the regressions that need no server.
 *
 *   automation-3   a REST response with many keys is flattened in linear time (it blocked the loop)
 *   automation-11  an HTML page in auto format, and a truncated RSS feed, are failed syncs
 *   automation-7   a stopped mesh uplink never redials its parent (and, regression-p3-8, the
 *                  hub's NOC draws the link down as soon as its socket closes)
 *   automation-4   an event body's `event` is the event type, never the alert's own name
 *   automation-12  a delivery the SSRF guard refuses is failed at once with the guard's reason
 *   automation-2   an empty hook body is parsed as "empty", not as an object a table takes as a row
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

process.env.DATA_DIR = process.env.DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'qa2-automation-unit-'));

const rest = require('../lib/data-sources/rest-resolver');
const rss = require('../lib/data-sources/rss-resolver');
const tab = require('../lib/data-sources/tabular');

const fetcherOf = (text, contentType = 'application/json') => async () => ({ text, contentType, status: 200 });

/* ============================== automation-3 ============================== */

test('automation-3: a 40,000-key REST response is flattened fast and capped', async () => {
  const big = {};
  for (let i = 0; i < 40000; i++) big[`key_${i}`] = `value ${i}`;
  const body = JSON.stringify(big);
  assert.ok(body.length < 1024 * 1024, 'under the 1 MB response cap');
  const t0 = process.hrtime.bigint();
  const r = await rest.resolveRest({ url: 'https://api.example.test/x' }, { fetcher: fetcherOf(body) });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  // Seconds before the fix; a few ms after. Generous for a slow CI box.
  assert.ok(ms < 1000, `took ${ms.toFixed(0)} ms`);
  assert.equal(Object.keys(r.data).length, tab.MAX_KEYS + 1, 'MAX_KEYS flattened keys plus `updated`');
  assert.equal(r.data.key_0, 'value 0');
});

test('automation-3: flattenObject keeps its output for small objects and nested arrays', () => {
  const out = rest.flattenObject({ a: { b: 1, c: [1, { d: 'x' }] }, 'E f': null }, '', {}, 0);
  assert.deepEqual(out, { a_b: 1, a_c_count: 2, a_c_1: 1, a_c_2_d: 'x', e_f: '' });
  // Keys that slug to the same name count once, as Object.keys did.
  const dup = {};
  for (let i = 0; i < tab.MAX_KEYS + 10; i++) dup[i % 2 ? `x-${i}` : `x ${i - 1}`] = i;
  const flat = rest.flattenObject(dup, '', {}, 0);
  assert.ok(Object.keys(flat).length <= tab.MAX_KEYS);
});

test('automation-3: a wide list of records keeps only the first columns, quickly', () => {
  const rec = {};
  for (let i = 0; i < 20000; i++) rec[`k${i}`] = i;
  const list = Array.from({ length: 40 }, () => rec);
  const t0 = Date.now();
  const table = tab.recordsToTable(list);
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(table.columns.length, tab.MAX_COLUMNS);
  assert.equal(table.records.length, 40);
});

/* ============================== automation-11 ============================== */

test('automation-11: an HTML page in auto format is an error, not a one-column table', async () => {
  const page = '<html><body><h1>502 Bad Gateway</h1></body></html>';
  await assert.rejects(rest.resolveRest({ url: 'https://api.example.test/x' }, { fetcher: fetcherOf(page, 'text/html') }),
    (e) => /web page, not JSON or CSV/.test(e.userMessage || e.message));
  // Even with a misleading content type, a body that is a page is not CSV.
  await assert.rejects(rest.resolveRest({ url: 'https://api.example.test/x', response_format: 'csv' }, { fetcher: fetcherOf('<!DOCTYPE html><html></html>', 'text/csv') }),
    (e) => /web page/.test(e.userMessage || e.message));
  // Real CSV still works, in auto and in csv mode.
  const ok = await rest.resolveRest({ url: 'https://api.example.test/x' }, { fetcher: fetcherOf('Item,Price\nTea,2.00\n', 'text/csv') });
  assert.equal(ok.table.columns.length, 2);
});

test('automation-11: a truncated RSS feed is an error; a complete one with no items is not', async () => {
  const good = '<?xml version="1.0"?><rss version="2.0"><channel><title>News</title><item><title>Headline one</title><link>http://example.com/1</link></item></channel></rss>';
  const ok = await rss.resolveRss({ url: 'https://feeds.example.test/rss' }, { fetcher: fetcherOf(good, 'application/rss+xml') });
  assert.equal(ok.data.item_count, 1);
  await assert.rejects(rss.resolveRss({ url: 'https://feeds.example.test/rss' }, { fetcher: fetcherOf(good.slice(0, 60), 'application/rss+xml') }),
    (e) => /cut off/.test(e.userMessage || e.message));
  const empty = await rss.resolveRss({ url: 'https://feeds.example.test/rss' }, { fetcher: fetcherOf('<rss version="2.0"><channel><title>Quiet</title></channel></rss>', 'application/rss+xml') });
  assert.equal(empty.data.item_count, 0);
  const atom = '<feed xmlns="http://www.w3.org/2005/Atom"><title>A</title><entry><title>E</title></entry></FEED>';
  assert.equal((await rss.resolveRss({ url: 'https://feeds.example.test/atom' }, { fetcher: fetcherOf(atom, 'application/atom+xml') })).data.item_count, 1);
});

/* ============================== automation-7 ============================== */

test('automation-7: a stopped uplink does not reconnect, and the parent sees it gone', async () => {
  const { createServer } = require('node:http');
  const { Server } = require('socket.io');
  const { io: connect } = require('socket.io-client');
  const setupMeshSocket = require('../ws/meshSocket');
  const pairing = require('../lib/mesh/pairing');
  const { Uplink } = require('../lib/mesh/uplink');
  const quiet = { log() {}, warn() {}, error() {} };

  const { token, tokenHash } = pairing.mintEdgeToken();
  const edge = { id: 'edge-1', peer_node_id: 'child-node', direction: 'down', grant_categories: ['health'], role_capabilities: ['consumes-telemetry'], revoked_at: null, token_expires_at: null };
  const http = createServer();
  const io = new Server(http, { pingInterval: 300, pingTimeout: 300 });
  let connects = 0;
  io.of('/mesh').on('connection', () => { connects += 1; });
  const wired = setupMeshSocket(io, {
    thisNodeId: 'hub-node', acceptEnrollment: () => true,
    findEdgeByTokenHash: (h) => (h === tokenHash ? edge : null), reloadEdge: (id) => (id === edge.id ? edge : null),
    onEnvelope: () => {}, logger: quiet,
  });
  const port = await new Promise((r) => http.listen(0, '127.0.0.1', () => r(http.address().port)));
  // rand 0.5 = no jitter: the first retry would come at exactly the base backoff (1 s).
  const up = new Uplink({ parentUrl: `http://127.0.0.1:${port}`, edgeToken: token, nodeId: 'child-node', connect, logger: quiet, rand: () => 0.5 });
  try {
    up.start();
    for (let i = 0; i < 200 && !wired.isConnected('child-node'); i++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(wired.isConnected('child-node'), 'connected first');
    assert.equal(connects, 1);
    // regression-p3-8: the NOC judges the link by the socket the hub watched close, not only by
    // the 10-minute report freshness.
    const { childLinkState } = require('../lib/mesh/edge-status');
    const { freshnessOf } = require('../lib/mesh/mirror-store');
    const nowSec = () => Math.floor(Date.now() / 1000);
    const reported = { ...edge, last_sync_at: nowSec() - 5 };
    assert.equal(childLinkState(reported, null, nowSec()), 'connected', 'connected while the socket is open');
    up.stop();
    await new Promise((r) => setTimeout(r, 2500));
    assert.equal(connects, 1, 'never redialled');
    assert.equal(wired.isConnected('child-node'), false, 'the parent shows it disconnected');
    assert.equal(childLinkState(reported, null, nowSec()), 'down', 'the NOC link is down at once, not 10 minutes later');
    assert.equal(freshnessOf(reported, nowSec()), 'stale', 'and the node is no longer live');
    assert.equal(up.connected, false);
  } finally {
    up.stop();
    io.close();
    await new Promise((r) => http.close(r));
  }
});

/* ============================== automation-4 + automation-12 ============================== */

function memoryDb() {
  const Database = require('better-sqlite3');
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE automation_events (id INTEGER PRIMARY KEY AUTOINCREMENT, workspace_id TEXT NOT NULL, type TEXT NOT NULL, data TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE automation_subscriptions (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, token_id TEXT, user_id TEXT, event TEXT NOT NULL,
      target_url TEXT NOT NULL, secret_enc TEXT, last_ok_at INTEGER, last_error TEXT, created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')));
    CREATE TABLE automation_deliveries (id INTEGER PRIMARY KEY AUTOINCREMENT, subscription_id TEXT NOT NULL, event_id INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', last_error TEXT,
      created_at INTEGER NOT NULL, UNIQUE (subscription_id, event_id));`);
  return db;
}

test('automation-4: `event` is the event type; the alert\'s own name is alert_event', () => {
  const ev = require('../lib/automation/events');
  const row = { id: 7, type: 'emergency_cleared', workspace_id: 'ws', created_at: 1_800_000_000,
    data: JSON.stringify({ alert_id: 'a1', alert_event: 'Fire alarm', headline: 'Fire', id: 'spoof', workspace_id: 'other' }) };
  const p = ev.present(row);
  assert.equal(p.event, 'emergency_cleared');
  assert.equal(p.alert_event, 'Fire alarm');
  assert.equal(p.id, '7');
  assert.equal(p.workspace_id, 'ws');
  // An event stored before the rename carried the alert's name in `event`.
  const legacy = ev.present({ ...row, type: 'emergency_raised', data: JSON.stringify({ event: 'Emergency', headline: 'x' }) });
  assert.equal(legacy.event, 'emergency_raised');
  assert.equal(legacy.alert_event, 'Emergency');
  const s = ev.sample('emergency_raised', 'ws');
  assert.equal(s.event, 'emergency_raised');
  assert.equal(s.alert_event, 'Fire alarm');
});

test('automation-12: a delivery to a refused address fails at once with the guard\'s reason', async () => {
  const ev = require('../lib/automation/events');
  const db = memoryDb();
  for (const [id, url] of [['s-meta', 'https://169.254.169.254/latest'], ['s-loop', 'https://127.0.0.1:9/x']]) {
    db.prepare("INSERT INTO automation_subscriptions (id, workspace_id, event, target_url) VALUES (?, 'ws', 'emergency_raised', ?)").run(id, url);
  }
  ev.emit(db, 'ws', 'emergency_raised', { headline: 'Fire' });
  const r = await ev.deliverDue(db);
  assert.equal(r.failed, 2, JSON.stringify(r));
  assert.equal(r.retry, 0, 'never retried: it can never succeed');
  for (const d of db.prepare('SELECT * FROM automation_deliveries').all()) {
    assert.equal(d.status, 'failed');
    assert.equal(d.attempts, 1);
    assert.match(d.last_error, /not allowed/);
  }
  for (const s of db.prepare('SELECT last_error FROM automation_subscriptions').all()) assert.match(s.last_error, /not allowed/);
});

/* ============================== automation-2 ============================== */

test('automation-2: an empty hook body parses as empty; malformed JSON as invalid', () => {
  const hooks = require('../lib/automation/hooks');
  assert.equal(hooks.parseBody(Buffer.alloc(0), 'application/json').format, 'empty');
  assert.equal(hooks.parseBody(Buffer.from('  \n'), '').format, 'empty');
  const bad = hooks.parseBody(Buffer.from('[{"Item":"Mocha"'), 'application/json');
  assert.equal(bad.format, 'invalid');
  assert.equal(bad.error, 'The body is not valid JSON.');
  assert.equal(hooks.parseBody(Buffer.from('{}'), 'application/json').format, 'json');
});
