'use strict';

/*
 * Offline proof-of-play DELIVERY (#1252 follow-up): a play recorded offline leaves the player only
 * when a reply from the server accounts for it.
 *
 * ⚠️ THE BUG: the web, Tizen, native and Android players cleared a sent batch 4 s after sending it,
 * whether or not the server got it (native even when aemit returned False). A batch sent into a
 * dying socket, or refused by a busy or full database (no reply at all), was lost for good: up to
 * 500 plays a time, and nothing anywhere recorded the loss. The server's reply carried counts only,
 * so a player could not tell which batch it answered.
 *
 * Now the reply echoes `batch_id` and names every id it settled (`ids`: stored, already stored,
 * refused for good), `retry` when it stopped part way; the player keeps a batch until then and
 * sends it again after a timeout. The server de-duplicates by client_event_id, so a resend is safe.
 *
 * The player halves run the SHIPPED code (the web player's functions out of index.html, the whole
 * Tizen app.js in a vm) against the SHIPPED server applier on a real database; only the transport is
 * simulated, because the cases are about what the transport loses.
 */

const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-pop-delivery-' + crypto.randomBytes(4).toString('hex'));
process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('../db/database');
const setupDeviceSocket = require('../ws/deviceSocket');
const OfflinePlayQueue = require('../lib/offline-play-queue');

const uid = (p) => p + '-' + crypto.randomBytes(4).toString('hex');
const nowSec = () => Math.floor(Date.now() / 1000);
let WS = null;
function workspace() {
  if (WS) return WS;
  const u = uid('u');
  db.prepare('INSERT INTO users (id, email, name) VALUES (?, ?, ?)').run(u, u + '@t.local', 'T');
  const org = uid('org');
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(org, 'Org', u);
  WS = uid('ws');
  db.prepare('INSERT INTO workspaces (id, organization_id, name, created_by) VALUES (?, ?, ?, ?)').run(WS, org, 'W', u);
  return WS;
}
function device(paired = true) {
  const id = uid('d');
  db.prepare('INSERT INTO devices (id, name, workspace_id, pairing_code) VALUES (?, ?, ?, ?)').run(id, 'tv ' + id, paired ? workspace() : null, crypto.randomUUID().slice(0, 6));
  return id;
}
function backfill(dev, plays, batchId) {
  const replies = [];
  setupDeviceSocket.applyPlayerEvent('play-event', dev, { device_id: dev, event: 'play_offline', plays, batch_id: batchId },
    { session: {}, reply: (e, p) => replies.push([e, p]) });
  return replies;
}
const rows = (dev) => db.prepare('SELECT client_event_id AS id, COUNT(*) AS n, MIN(started_at) AS s FROM play_logs WHERE device_id = ? GROUP BY client_event_id ORDER BY s').all(dev);
const mkPlays = (n, start, name = 'ad.mp4') => Array.from({ length: n }, (_, i) => ({
  client_event_id: uid('e'), content_id: null, widget_id: null, content_name: name, started_at: start + i * 15, ended_at: start + i * 15 + 15, completed: true,
}));

/* ================================ the server's reply ================================ */

test('server: the reply echoes the batch and names every id it settled (stored, already stored, refused)', () => {
  const dev = device();
  const good = mkPlays(3, nowSec() - 3600);
  const old = mkPlays(1, nowSec() - 40 * 86400);
  const r1 = backfill(dev, [...good, ...old], 'b-1');
  assert.equal(r1.length, 1);
  assert.equal(r1[0][0], 'device:play-offline-ack');
  const a1 = r1[0][1];
  assert.equal(a1.batch_id, 'b-1');
  assert.deepEqual([...a1.ids].sort(), [...good, ...old].map((p) => p.client_event_id).sort(), 'the refused one is settled too');
  assert.equal(a1.written, 3);
  assert.equal(a1.rejected, 1);
  assert.equal(a1.retry, undefined);
  // A resend (the reply was lost): nothing new is written, and every id is settled again.
  const a2 = backfill(dev, [...good, ...old], 'b-1')[0][1];
  assert.equal(a2.written, 0);
  assert.equal(a2.ids.length, 4);
  assert.deepEqual(rows(dev).map((r) => [r.id, r.n, r.s]), good.map((p) => [p.client_event_id, 1, p.started_at]));
});

test('server: a write that fails part way stops the batch, settles only what landed and asks for a retry', () => {
  const dev = device();
  const plays = mkPlays(4, nowSec() - 3600);
  plays[2].content_name = 'boom.mp4';
  db.exec("CREATE TEMP TRIGGER pop_boom BEFORE INSERT ON play_logs WHEN NEW.content_name = 'boom.mp4' BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END");
  let a;
  try { a = backfill(dev, plays, 'b-2')[0][1]; } finally { db.exec('DROP TRIGGER IF EXISTS temp.pop_boom'); }
  assert.equal(a.retry, true);
  assert.deepEqual(a.ids, plays.slice(0, 2).map((p) => p.client_event_id));
  assert.equal(rows(dev).length, 2);
  const again = backfill(dev, plays.slice(2), 'b-2')[0][1];
  assert.equal(again.written, 2);
  assert.equal(rows(dev).length, 4);
});

test('server: fields of the wrong type are refused or stored, never thrown on (no poison entry)', () => {
  const dev = device();
  const [p] = mkPlays(1, nowSec() - 600);
  Object.assign(p, { content_id: { x: 1 }, widget_id: true, content_name: ['a'], zone_id: 7 });
  const replies = backfill(dev, [p], 'b-3');
  assert.equal(replies.length, 1, 'a reply, so the player is not left retrying for ever');
  assert.deepEqual(replies[0][1].ids, [p.client_event_id]);
  const row = db.prepare('SELECT content_id, widget_id, content_name, zone_id FROM play_logs WHERE client_event_id = ?').get(p.client_event_id);
  assert.deepEqual({ ...row }, { content_id: null, widget_id: null, content_name: 'Unknown', zone_id: '7' });
});

test('server: an unpaired device settles every id and writes nothing (QA pass 7 devices-p7-5)', () => {
  const dev = device(false);
  const plays = mkPlays(3, nowSec() - 600);
  const a = backfill(dev, plays, 'b-4')[0][1];
  assert.equal(a.unpaired, true);
  assert.equal(a.batch_id, 'b-4');
  assert.deepEqual(a.ids, plays.map((p) => p.client_event_id));
  assert.equal(rows(dev).length, 0);
});

test('replica: an offline batch is settled with the player once it is in the outbox, so resends do not pile up', async () => {
  const pt = require('../lib/mesh/player-termination');
  const edgeId = uid('edge');
  db.prepare(`INSERT INTO mesh_edges (id, peer_node_id, direction, role_capabilities, grant_categories, transport_direction, tls_verify, created_at, token_hash, token_expires_at)
              VALUES (?, 'primary-x', 'down', ?, ?, 'they-dial', 1, ?, 'y', ?)`)
    .run(edgeId, JSON.stringify(['serves-dashboard', 'terminates-players']), JSON.stringify(['workspace-replication']), nowSec(), nowSec() + 3600);
  const edge = db.prepare('SELECT * FROM mesh_edges WHERE id = ?').get(edgeId);
  pt.attach({ db, readFrom: async () => ({ ok: false }), writeTo: async () => ({ ok: false, offline: true, reason: 'primary down' }), onReply() {}, logger: { warn() {} } });
  try {
    const dev = 'dev-' + uid('r');
    const plays = mkPlays(3, nowSec() - 600);
    const replies = [];
    pt.forwardEvent(db, edge, dev, 'play-event', { device_id: dev, event: 'play_offline', plays, batch_id: 'b-r' }, { reply: (e, p) => replies.push([e, p]) }, null);
    assert.deepEqual(replies, [['device:play-offline-ack', { batch_id: 'b-r', ids: plays.map((p) => p.client_event_id), queued: true }]]);
    assert.equal(pt.pendingCount(db, edgeId), 1, 'queued once, for the primary');
    const live = [];
    pt.forwardEvent(db, edge, dev, 'play-event', { device_id: dev, event: 'play_start', content_id: 'c1' }, { reply: (e, p) => live.push([e, p]) }, null);
    assert.deepEqual(live, [], 'a live play is not answered');
  } finally { pt.detach(); }
});

/* ================================ the queue's rules ================================ */

function queueOf(n, start = 1_800_000_000) {
  const q = new OfflinePlayQueue();
  for (let i = 0; i < n; i++) q.add(OfflinePlayQueue.makePlay({ client_event_id: q.newId(), content_name: 'a', started_at: start + i * 15, ended_at: start + i * 15 + 15, completed: true }));
  return q;
}
const replyTo = (b, extra) => ({ received: b.plays.length, batch_id: b.batch_id, ids: b.plays.map((p) => p.client_event_id), ...extra });

test('queue: THE BUG, nothing leaves because time passed; the same batch goes again after the timeout', () => {
  const q = queueOf(5);
  const b1 = q.nextBatch(0);
  assert.equal(b1.plays.length, 5);
  assert.equal(q.nextBatch(4000), null, 'nothing new while it awaits its reply');
  assert.equal(q.size(), 5, 'still queued after the old 4 s grace');
  assert.equal(q.waitMs(4000), OfflinePlayQueue.ACK_TIMEOUT_MS - 4000);
  const b2 = q.nextBatch(OfflinePlayQueue.ACK_TIMEOUT_MS);
  assert.equal(b2.batch_id, b1.batch_id);
  assert.deepEqual(b2.plays, b1.plays);
  assert.equal(q.onAck(replyTo(b2)), true);
  assert.equal(q.size(), 0);
  assert.equal(q.waitMs(0), -1);
});

test('queue: a late reply for batch A cannot clear batch B', () => {
  const q = queueOf(600);
  const late = replyTo(q.nextBatch(0));
  assert.equal(q.onAck(replyTo(q.nextBatch(OfflinePlayQueue.ACK_TIMEOUT_MS))), true);
  const b = q.nextBatch(OfflinePlayQueue.ACK_TIMEOUT_MS + 1);
  assert.equal(b.plays.length, 100);
  q.onAck(late);
  assert.equal(q.size(), 100, 'B stays queued');
  assert.equal(q.nextBatch(OfflinePlayQueue.ACK_TIMEOUT_MS + 2), null, 'and still awaits its own reply');
});

test('queue: retry keeps the rest; a reply that settles nothing does not spin', () => {
  const q = queueOf(5);
  const b = q.nextBatch(0);
  assert.equal(q.onAck(replyTo(b, { ids: b.plays.slice(0, 2).map((p) => p.client_event_id), retry: true })), true);
  assert.equal(q.size(), 3);
  assert.equal(q.nextBatch(1), null);
  const again = q.nextBatch(OfflinePlayQueue.ACK_TIMEOUT_MS);
  assert.equal(again.batch_id, b.batch_id);
  assert.equal(again.plays.length, 3);
  assert.equal(q.onAck(replyTo(again, { ids: [] })), false);
  assert.equal(q.nextBatch(OfflinePlayQueue.ACK_TIMEOUT_MS + 1), null);
});

test('queue: an older server (counts only) settles the batch; the reply owed to a resend is swallowed', () => {
  const q = queueOf(600);
  q.nextBatch(0);
  q.nextBatch(OfflinePlayQueue.ACK_TIMEOUT_MS);                 // sent twice on this connection
  assert.equal(q.onAck({ received: 500, written: 500, rejected: 0 }), true);
  assert.equal(q.size(), 100);
  q.nextBatch(OfflinePlayQueue.ACK_TIMEOUT_MS + 1);             // B, its send lost
  assert.equal(q.onAck({ received: 500, written: 0, rejected: 0 }), false, 'A\'s second reply cannot settle B');
  assert.equal(q.size(), 100);
  q.connectionChanged();
  assert.equal(q.onAck({ received: 100, written: 100, rejected: 0 }), false, 'nothing in flight on this connection');
  assert.equal(q.size(), 100);
});

test('queue: once a connection has carried ids, a count-only reply on it settles nothing (an older primary relayed by a replica, V-5)', () => {
  const q = queueOf(1000);   // B as big as A: the received-count check cannot tell them apart
  const a = q.nextBatch(0);
  assert.equal(q.onAck({ batch_id: a.batch_id, ids: a.plays.map((p) => p.client_event_id), queued: true }), true, 'the replica settles A');
  q.nextBatch(1);                                                  // B in flight, its send lost
  assert.equal(q.onAck({ received: 500, written: 500, rejected: 0 }), false, 'the old primary\'s late answer to A');
  assert.equal(q.size(), 500, 'B stays queued');
  q.connectionChanged();
  q.nextBatch(2);
  assert.equal(q.onAck({ received: 500, written: 500, rejected: 0 }), true, 'a new connection to an older server still settles');
  assert.equal(q.size(), 0);
});

test('queue: resends back off to the cap; clear and restore forget the batch in flight', () => {
  const q = queueOf(1);
  let t = 0;
  const waits = [];
  for (let i = 0; i < 6; i++) { q.nextBatch(t); const w = q.waitMs(t); waits.push(w); t += w; }
  assert.deepEqual(waits, [30000, 60000, 120000, 240000, 300000, 300000]);
  q.clear();
  assert.equal(q.waitMs(t), -1);
  const r = queueOf(2);
  r.nextBatch(0);
  r.restore(r.serialize());
  assert.equal(r.waitMs(0), -1);
  assert.equal(r.size(), 2);
});

/* ================================ players + server ================================ */

function fakeClock() {
  const c = { now: Date.now(), timers: [], seq: 0 };
  c.setTimeout = (fn, ms) => { const id = ++c.seq; c.timers.push({ id, fn, at: c.now + Math.max(0, Number(ms) || 0) }); return id; };
  c.clearTimeout = (id) => { c.timers = c.timers.filter((t) => t.id !== id); };
  const RealDate = Date;
  function FakeDate(...a) { return a.length ? new RealDate(...a) : new RealDate(c.now); }
  FakeDate.now = () => c.now; FakeDate.UTC = RealDate.UTC; FakeDate.parse = RealDate.parse; FakeDate.prototype = RealDate.prototype;
  c.Date = FakeDate;
  return c;
}
// The transport. plan: one mode per play_offline send (then 'ok'): ok | drop-send | drop-reply.
function wireFor(dev) {
  const w = { up: false, plan: [], inbox: [], deliver: null, sends: 0 };
  w.toServer = (ev, data) => {
    if (ev !== 'device:play-event' || !data || data.event !== 'play_offline') return;
    w.sends++;
    const mode = w.plan.length ? w.plan.shift() : 'ok';
    if (!w.up || mode === 'drop-send') return;
    for (const [e, p] of backfill(dev, JSON.parse(JSON.stringify(data.plays)), data.batch_id)) if (mode !== 'drop-reply') w.inbox.push([e, p]);
  };
  return w;
}
async function advance(c, w, ms) {
  const end = c.now + ms;
  for (let i = 0; i < 1000; i++) {
    while (w.inbox.length) { const [e, p] = w.inbox.shift(); if (w.up && w.deliver) w.deliver(e, JSON.parse(JSON.stringify(p))); }
    c.timers.sort((a, b) => a.at - b.at || a.id - b.id);
    const t = c.timers[0];
    if (!t || t.at > end) break;
    c.timers.shift();
    c.now = Math.max(c.now, t.at);
    t.fn();
  }
  c.now = end;
}

const HTML = fs.readFileSync(path.join(__dirname, '../player/index.html'), 'utf8');
const QUEUE_SRC = fs.readFileSync(path.join(__dirname, '../lib/offline-play-queue.js'), 'utf8');
function extract(name) {
  const start = HTML.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} exists in index.html`);
  let depth = 0;
  for (let i = HTML.indexOf('{', start); i < HTML.length; i++) {
    if (HTML[i] === '{') depth++;
    if (HTML[i] === '}' && --depth === 0) return HTML.slice(start, i + 1);
  }
  throw new Error('unbalanced ' + name);
}
// The web player's offline proof-of-play, as shipped: its declarations and functions out of index.html.
function webPlayer(dev, clock, wire, storage) {
  const socket = { connected: false, emit: (e, d) => wire.toServer(e, d) };
  const scope = {
    console: { log() {} }, LINK_SUFFIX: '', socket, config: { deviceId: dev },
    localStorage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)) },
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, Date: clock.Date, window: { addEventListener() {} },
  };
  scope.self = scope;
  vm.createContext(scope);
  vm.runInContext(QUEUE_SRC, scope);
  const at = HTML.indexOf('let offlinePlayOpen = null;');
  vm.runInContext(HTML.slice(at, HTML.indexOf('function persistOfflinePlays(', at)) + '\n' +
    ['persistOfflinePlays', 'queueOfflinePlay', 'flushOfflinePlays', 'onOfflinePlaysAck', 'offlinePlaysLink'].map(extract).join('\n'), scope);
  const run = (s) => vm.runInContext(s, scope);
  wire.deliver = (e, p) => { if (e === 'device:play-offline-ack') { scope.__ack = p; run('onOfflinePlaysAck(__ack)'); } };
  return {
    run,
    queue(n, start) { for (let i = 0; i < n; i++) { scope.__o = { content_id: null, widget_id: null, content_name: 'ad.mp4', started_at: start + i * 15 }; run('queueOfflinePlay(__o, true)'); } },
    up() { socket.connected = true; wire.up = true; run("offlinePlaysLink('connect')"); run("offlinePlaysLink('registered')"); },
    down() { socket.connected = false; wire.up = false; run("offlinePlaysLink('disconnect')"); },
  };
}
const stored = (storage) => { const q = new OfflinePlayQueue(); q.restore(storage.get('st_offline_plays') || ''); return q.entries; };

async function webCase(plan, between) {
  const dev = device();
  const clock = fakeClock();
  const wire = wireFor(dev);
  const storage = new Map();
  const p = webPlayer(dev, clock, wire, storage);
  p.queue(5, nowSec() - 3600);
  const want = stored(storage).map((e) => [e.client_event_id, 1, e.started_at]);
  assert.equal(want.length, 5);
  wire.plan = plan;
  p.up();
  await advance(clock, wire, 1000);
  await between(p, clock, wire);
  await advance(clock, wire, 10 * 60 * 1000);
  assert.deepEqual(rows(dev).map((r) => [r.id, r.n, r.s]), want, 'exactly one row per play, with its own start');
  assert.equal(stored(storage).length, 0, 'and the player holds nothing back');
  return wire;
}

test('web player: a send lost before the server has it is sent again (it was cleared after 4 s)', async () => {
  await webCase(['drop-send'], async (p, clock, wire) => { p.down(); await advance(clock, wire, 10000); p.up(); });
});

test('web player: a half-open link (send lost, socket still looks up) is resent after the timeout', async () => {
  const wire = await webCase(['drop-send'], async () => {});
  assert.equal(wire.sends, 2);
});

test('web player: a reply lost after the write is resent and counted once', async () => {
  await webCase(['drop-reply'], async (p, clock, wire) => { p.down(); await advance(clock, wire, 10000); p.up(); });
});

test('web player: a write the database refused (no reply) is sent again once it recovers', async () => {
  db.exec("CREATE TEMP TRIGGER pop_full BEFORE INSERT ON play_logs BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END");
  let dropped = false;
  try {
    await webCase([], async (p, clock, wire) => { await advance(clock, wire, 5000); db.exec('DROP TRIGGER IF EXISTS temp.pop_full'); dropped = true; });
  } finally { if (!dropped) db.exec('DROP TRIGGER IF EXISTS temp.pop_full'); }
});

test('web player: nothing is sent before the socket has registered (the server would refuse it unanswered)', () => {
  const dev = device();
  const clock = fakeClock();
  const wire = wireFor(dev);
  const p = webPlayer(dev, clock, wire, new Map());
  p.queue(2, nowSec() - 600);
  wire.up = true;
  p.run("socket.connected = true; offlinePlaysLink('connect'); flushOfflinePlays();");
  assert.equal(wire.sends, 0);
  p.run("offlinePlaysLink('registered')");
  assert.equal(wire.sends, 1);
});

/* Tizen: the whole app.js booted in a vm (harness of qa7-devices-tizen-app.test.js). */
function tizenApp(dev, clock, wire, storage) {
  const TIZEN = path.join(__dirname, '..', '..', 'tizen', 'js');
  const rec = (over) => new Proxy({}, {
    get(t, k) { if (over && k in over) return over[k]; if (k in t) return t[k]; if (typeof k === 'symbol' || k === 'then') return undefined; return () => {}; },
    set(t, k, v) { t[k] = v; return true; },
  });
  const el = (id) => {
    const cls = new Set(['hidden']);
    return { id, style: {}, value: '', textContent: '', className: '', innerHTML: '', children: [],
      classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) },
      addEventListener() {}, removeEventListener() {}, focus() {}, appendChild(c) { return c; }, setAttribute() {}, getAttribute() { return null; }, querySelectorAll() { return []; } };
  };
  const els = {};
  const players = [];
  const sockets = [];
  function io() {
    const handlers = {};
    const s = { connected: false, handlers, on(e, f) { handlers[e] = f; }, onAny() {}, io: { on() {} }, emit(e, d) { if (s.connected) wire.toServer(e, d); }, disconnect() { s.connected = false; } };
    sockets.push(s);
    return s;
  }
  function WallZoneRenderer() { return rec(); }
  WallZoneRenderer.wanted = () => false;
  const sb = {
    console: { log() {}, warn() {}, error() {} }, Date: clock.Date, JSON, Math, Promise, Object, Array, String, Number, Error, Uint8Array, Intl,
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, setInterval: () => 0, clearInterval() {},
    localStorage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) },
    document: { getElementById: (id) => (id === 'screenOffOverlay' || id === 'infoOverlay' ? null : (els[id] = els[id] || el(id))), createElement: el, addEventListener() {}, querySelectorAll: () => [], body: el('body'), visibilityState: 'visible', hidden: false },
    navigator: { onLine: true, language: 'en' }, location: { reload() {} },
    PlaylistPlayer: function () { const p = rec({ park: () => false }); players.push(p); return p; },
    ZoneRenderer: function () { return rec({ active: () => false }); }, WallZoneRenderer,
    WallController: function () { return rec({ active: () => false }); }, GroupSyncController: function () { return rec(); }, PipOverlay: function () { return rec(); },
    io, XMLHttpRequest: function () {},
  };
  sb.window = sb; sb.self = sb; sb.addEventListener = () => {};
  vm.createContext(sb);
  for (const f of ['schedule-eval.js', 'video-plan.js', 'media-cache.js', 'offline-plan.js', 'offline-plan-tizen.js', 'offline-play-queue.js', 'campaign.js', 'capabilities.js', 'app.js']) {
    if (f === 'app.js') sb.MediaCache.create = () => new sb.MediaCache({ available: () => false, loadIndex: () => ({}), saveIndex() {}, httpRange: () => null, appendPart: () => 0, promotePart: () => null, remove() {} });
    vm.runInContext(fs.readFileSync(path.join(TIZEN, f), 'utf8'), sb, { filename: f });
  }
  const sock = () => sockets[sockets.length - 1];
  wire.deliver = (e, p) => { const h = sock().handlers[e]; if (h) h(p); };
  return {
    queue(n) {
      for (let i = 0; i < n; i++) {
        players[0].onPlayEvent({ device_id: dev, event: 'play_start', content_id: 'c' + i, widget_id: null, content_name: 'ad.mp4', duration_sec: 15 });
        clock.now += 15000;
        players[0].onPlayEvent({ device_id: dev, event: 'play_end', content_id: 'c' + i, widget_id: null, content_name: 'ad.mp4', completed: true });
      }
    },
    up() { const s = sock(); s.connected = true; wire.up = true; s.handlers.connect(); s.handlers['device:registered']({ device_id: dev, device_token: 'tok', status: 'online' }); },
    down() { const s = sock(); s.connected = false; wire.up = false; s.handlers.disconnect('transport close'); },
  };
}

async function tizenCase(plan, between) {
  const dev = device();
  const clock = fakeClock();
  clock.now -= 3600 * 1000;   // the plays happened an hour ago
  const wire = wireFor(dev);
  const storage = new Map([['st_server_url', 'https://cms.example'], ['st_device_id', dev], ['st_device_token', 'tok']]);
  const app = tizenApp(dev, clock, wire, storage);
  app.queue(5);
  clock.now = Date.now();
  const want = stored(storage).map((e) => [e.client_event_id, 1, e.started_at]);
  assert.equal(want.length, 5);
  wire.plan = plan;
  app.up();
  await advance(clock, wire, 1000);
  await between(app, clock, wire);
  await advance(clock, wire, 10 * 60 * 1000);
  assert.deepEqual(rows(dev).map((r) => [r.id, r.n, r.s]), want, 'exactly one row per play, with its own start');
  assert.equal(stored(storage).length, 0, 'and the TV holds nothing back');
}

test('Tizen: a send lost before the server has it is sent again after the reconnect', async () => {
  await tizenCase(['drop-send'], async (app, clock, wire) => { app.down(); await advance(clock, wire, 10000); app.up(); });
});

test('Tizen: a write the database refused (no reply) is sent again once it recovers', async () => {
  db.exec("CREATE TEMP TRIGGER pop_full2 BEFORE INSERT ON play_logs BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END");
  let dropped = false;
  try {
    await tizenCase([], async (app, clock, wire) => { await advance(clock, wire, 5000); db.exec('DROP TRIGGER IF EXISTS temp.pop_full2'); dropped = true; });
  } finally { if (!dropped) db.exec('DROP TRIGGER IF EXISTS temp.pop_full2'); }
});

test('Tizen: a reply lost after the write is resent and counted once', async () => {
  await tizenCase(['drop-reply'], async (app, clock, wire) => { app.down(); await advance(clock, wire, 10000); app.up(); });
});
