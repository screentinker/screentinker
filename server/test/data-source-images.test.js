'use strict';

/*
 * #940: image URLs from a data source as slide images (lib/data-sources/images.js).
 *
 * The server downloads a URL that came from THIRD-PARTY data, so most of this file is about what it
 * must refuse: loopback, private ranges, cloud metadata (even when private is opened), a redirect to
 * any of those, a hostname that resolves to one (the rebinding pattern), an oversized body, bytes
 * that are not an image whatever the Content-Type says, a decompression bomb, a server that never
 * answers. Then the managed library item itself: dedupe, replace with a revision bump on change, the
 * last good image kept on failure, cleanup, quota, the stored schema, the render and widget_media,
 * XSS, and the scale-out rules.
 *
 * A local HTTP server plays the CMS. It listens on 127.0.0.1, which the guard refuses by default, so
 * the tests that should succeed open exactly that address with OUTBOUND_ALLOW_HOSTS, the operator
 * setting a self-hoster would use for a CMS on the LAN (lib/ssrf-guard.js #618).
 */

const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const zlib = require('node:zlib');
const http = require('node:http');
const dns = require('node:dns');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-dsimg-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-dsimg';
delete process.env.OUTBOUND_ALLOW_PRIVATE;
delete process.env.OUTBOUND_ALLOW_HOSTS;

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { db } = require('../db/database');
const images = require('../lib/data-sources/images');
const slideRender = require('../lib/slide-render');
const deck = require('../lib/slide-deck');
const { slideMediaFor } = require('../lib/slide-media');

/* ── tiny valid PNGs (the real sniffer and thumbnailer accept them) ───────────────────────── */
const CRC = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(w, h, [r, g, b]) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w }, () => [r, g, b]).flat())]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk('IEND', Buffer.alloc(0))]);
}
// A PNG whose header DECLARES 50000x50000 (a 10 GB bitmap) in a few dozen bytes.
function bombPng() {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(50000, 0); ihdr.writeUInt32BE(50000, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.alloc(100))), chunk('IEND', Buffer.alloc(0))]);
}

const RED = png(4, 3, [255, 0, 0]);
const BLUE = png(3, 4, [0, 0, 255]);
const GREEN = png(5, 5, [0, 255, 0]);

/* ── the CMS ───────────────────────────────────────────────────────────────────────────── */
let changing = RED;
const versioned = { etag: '"v1"', bytes: RED };
let failing = false;
const hits = {};
const server = http.createServer((req, res) => {
  const p = req.url.split('?')[0];
  hits[p] = (hits[p] || 0) + 1;
  // Distinct bytes per path (a colour from the path's hash), so a test is not deduped against another's.
  if (p.startsWith('/u/')) { const h = crypto.createHash('sha256').update(p).digest(); res.setHeader('Content-Type', 'image/png'); return res.end(png(4, 4, [h[0], h[1], h[2]])); }
  if (p === '/a.png') { res.setHeader('Content-Type', 'image/png'); return res.end(RED); }
  if (p === '/a-copy.png') { res.setHeader('Content-Type', 'image/png'); return res.end(RED); }
  if (p === '/b.png') { res.setHeader('Content-Type', 'image/png'); return res.end(BLUE); }
  if (p === '/changing.png') {
    if (failing) { res.statusCode = 500; return res.end('oops'); }
    res.setHeader('Content-Type', 'image/png'); return res.end(changing);
  }
  // A CMS that answers conditional requests for whatever it serves NOW (versioned.etag / bytes).
  if (p === '/versioned.png') {
    if (req.headers['if-none-match'] === versioned.etag) { res.statusCode = 304; return res.end(); }
    res.setHeader('ETag', versioned.etag); res.setHeader('Content-Type', 'image/png'); return res.end(versioned.bytes);
  }
  if (p === '/etag.png') {
    if (req.headers['if-none-match'] === '"v1"') { res.statusCode = 304; return res.end(); }
    res.setHeader('ETag', '"v1"'); res.setHeader('Content-Type', 'image/png'); return res.end(GREEN);
  }
  // Says image/png, is HTML with a script: the Content-Type must not be believed.
  if (p === '/liar.png') { res.setHeader('Content-Type', 'image/png'); return res.end('<html><script>alert(1)</script></html>'); }
  if (p === '/page.svg') { res.setHeader('Content-Type', 'image/svg+xml'); return res.end('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'); }
  if (p === '/big.png') { res.setHeader('Content-Type', 'image/png'); return res.end(Buffer.concat([RED, Buffer.alloc(200 * 1024)])); }
  if (p === '/bomb.png') { res.setHeader('Content-Type', 'image/png'); return res.end(bombPng()); }
  if (p === '/slow.png') { res.setHeader('Content-Type', 'image/png'); res.write(RED.subarray(0, 8)); return; /* never ends */ }
  if (p === '/to-metadata') { res.statusCode = 302; res.setHeader('Location', 'http://169.254.169.254/latest/meta-data/'); return res.end(); }
  if (p === '/to-private') { res.statusCode = 302; res.setHeader('Location', 'http://10.0.0.7/x.png'); return res.end(); }
  if (p === '/to-other-loopback') { res.statusCode = 302; res.setHeader('Location', `http://127.0.0.2:${PORT}/a.png`); return res.end(); }
  res.statusCode = 404; res.end();
});
let PORT = 0;
let BASE = '';
const url = (p) => `${BASE}${p}`;

const WS = 'ws-940';
const OWNER = 'u-940';
let seq = 0;
const allow = () => { process.env.OUTBOUND_ALLOW_HOSTS = '127.0.0.1'; };
const deny = () => { delete process.env.OUTBOUND_ALLOW_HOSTS; delete process.env.OUTBOUND_ALLOW_PRIVATE; };

/** A fresh source + a slide widget binding `fields` of it as images. */
function source(fields, { kind = 'image' } = {}) {
  const id = `ds-${++seq}`;
  const slug = `cms${seq}`;
  db.prepare("INSERT INTO data_sources (id, workspace_id, slug, name, type, config) VALUES (?, ?, ?, ?, 'manual', '{}')").run(id, WS, slug, 'CMS ' + seq);
  const elements = fields.map((f, i) => ({ slot: `p${i}`, kind, box: { x: 0, y: 0, w: 50, h: 50 }, content_ds: `{{ds:${slug}.${f}}}` }));
  const wid = `w-${id}`;
  db.prepare("INSERT INTO widgets (id, workspace_id, widget_type, name, config, updated_at) VALUES (?, ?, 'slide', 'S', ?, 100)")
    .run(wid, WS, JSON.stringify({ template: { elements }, fields: {} }));
  return { id, slug, wid, row: () => db.prepare('SELECT * FROM data_sources WHERE id = ?').get(id) };
}
const fieldRow = (sid, f) => { const r = db.prepare('SELECT * FROM data_source_image_fields WHERE data_source_id = ? AND field = ?').get(sid, f); return r ? { ...r } : null; };
const content = (id) => { const r = db.prepare('SELECT * FROM content WHERE id = ?').get(id); return r ? { ...r } : null; };
const mapping = (sid, u) => { const r = db.prepare('SELECT * FROM data_source_images WHERE data_source_id = ? AND url_hash = ?').get(sid, images.urlHash(u)); return r ? { ...r } : null; };
const status = (sid) => JSON.parse(db.prepare('SELECT image_status FROM data_sources WHERE id = ?').get(sid).image_status || 'null');

const DEFAULTS = { ...images.LIMITS };
before(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  PORT = server.address().port;
  BASE = `http://127.0.0.1:${PORT}`;
  db.prepare("INSERT INTO users (id, email, password_hash, role) VALUES (?, 'ds940@t.local', 'x', 'user')").run(OWNER);
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run('org-940', 'O', OWNER);
  db.prepare("INSERT INTO workspaces (id, organization_id, name) VALUES (?, 'org-940', 'W')").run(WS);
});
after(() => { server.closeAllConnections?.(); server.close(); deny(); });
beforeEach(() => {
  images._reset();
  Object.assign(images.LIMITS, DEFAULTS, { recheckSec: 0, retryBaseSec: 0, timeoutMs: 3000, idleTimeoutMs: 2000 });
  deny();
  failing = false;
});

/* ================================ SSRF ================================ */

test('loopback is refused by default: nothing fetched, nothing stored, a dashboard warning without the address', async () => {
  const s = source(['photo']);
  const before = hits['/a.png'] || 0;
  const r = await images.syncImages(s.row(), { photo: url('/a.png') });
  assert.equal(hits['/a.png'] || 0, before, 'the request never reached the server');
  assert.equal(fieldRow(s.id, 'photo'), null);
  assert.equal(r.summary.failed, 1);
  const m = mapping(s.id, url('/a.png'));
  assert.equal(m.status, 'error');
  assert.equal(m.content_id, null);
  assert.match(m.last_error, /not allowed/i);
  assert.doesNotMatch(JSON.stringify(status(s.id)), /blocked-ip|127\.0\.0\.1:\d+.*blocked/, 'no internal reason leaks');
});

test('private ranges and cloud metadata are refused; metadata even with OUTBOUND_ALLOW_PRIVATE', async () => {
  const s = source(['a', 'b', 'c', 'd', 'e']);
  process.env.OUTBOUND_ALLOW_PRIVATE = '1';
  const data = {
    a: 'http://169.254.169.254/latest/meta-data/iam/', b: 'http://[fd00:ec2::254]/', c: 'http://100.100.100.200/x.png',
    d: 'http://[::ffff:169.254.169.254]/', e: 'http://0.0.0.0/x.png',
  };
  const r = await images.syncImages(s.row(), data);
  assert.equal(r.summary.failed, 5);
  for (const u of Object.values(data)) assert.match(mapping(s.id, new URL(u).toString()).last_error, /not allowed/i, u);
  deny();
  const t = source(['p', 'q', 'r']);
  const r2 = await images.syncImages(t.row(), { p: 'http://10.1.2.3/x.png', q: 'http://192.168.0.10/x.png', r: 'http://[::1]/x.png' });
  assert.equal(r2.summary.failed, 3, 'RFC 1918 and ::1 refused on a default (hosted) configuration');
});

test('a redirect is re-vetted: to metadata, to a private address, to another loopback address', async () => {
  allow();   // the CMS itself (127.0.0.1) is opened; nothing it redirects to is
  const s = source(['m', 'p', 'n']);
  const r = await images.syncImages(s.row(), { m: url('/to-metadata'), p: url('/to-private'), n: url('/to-other-loopback') });
  assert.equal(r.summary.failed, 3);
  for (const [f, u] of [['m', '/to-metadata'], ['p', '/to-private'], ['n', '/to-other-loopback']]) {
    assert.equal(fieldRow(s.id, f), null, f);
    assert.match(mapping(s.id, url(u)).last_error, /not allowed/i, f);
  }
});

test('DNS rebinding: a name resolving to loopback is refused, and the vetted address is pinned (one lookup)', async () => {
  const real = dns.promises.lookup;
  let calls = 0;
  dns.promises.lookup = async (host, opts) => {
    if (host === 'rebind.test') { calls++; return [{ address: '127.0.0.1', family: 4 }]; }
    if (host === 'multi.test') { calls++; return [{ address: '93.184.216.34', family: 4 }, { address: '127.0.0.1', family: 4 }]; }
    return real(host, opts);
  };
  try {
    const s = source(['x', 'y']);
    const before = hits['/a.png'] || 0;
    const r = await images.syncImages(s.row(), { x: `http://rebind.test:${PORT}/a.png`, y: `http://multi.test:${PORT}/a.png` });
    assert.equal(r.summary.failed, 2, 'any private answer among the addresses refuses the host');
    assert.equal(hits['/a.png'] || 0, before, 'and the local server was never reached');
    assert.equal(calls, 2, 'one resolution per host: the socket is pinned to it, never resolved again');
  } finally { dns.promises.lookup = real; }
});

test('oversized, wrong type (whatever the Content-Type says), SVG and a decompression bomb are refused', async () => {
  allow();
  images.LIMITS.maxBytes = 64 * 1024;
  const s = source(['big', 'liar', 'svg', 'bomb']);
  const r = await images.syncImages(s.row(), { big: url('/big.png'), liar: url('/liar.png'), svg: url('/page.svg'), bomb: url('/bomb.png') });
  assert.equal(r.summary.failed, 4);
  assert.match(mapping(s.id, url('/big.png')).last_error, /larger than/i);
  assert.match(mapping(s.id, url('/liar.png')).last_error, /JPEG, PNG, GIF or WebP/);
  assert.match(mapping(s.id, url('/page.svg')).last_error, /JPEG, PNG, GIF or WebP/);
  assert.match(mapping(s.id, url('/bomb.png')).last_error, /too large \(50000x50000/);
  for (const f of ['big', 'liar', 'svg', 'bomb']) assert.equal(fieldRow(s.id, f), null);
  const dir = require('../config').contentDir;
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.part')) : [];
  assert.deepEqual(files, [], 'no staged file left behind');
});

test('a server that never finishes is cut off by the timeout, and the sync goes on', async () => {
  allow();
  images.LIMITS.timeoutMs = 600; images.LIMITS.idleTimeoutMs = 400;
  const s = source(['slow', 'ok']);
  const t0 = Date.now();
  const r = await images.syncImages(s.row(), { slow: url('/slow.png'), ok: url('/b.png') });
  assert.ok(Date.now() - t0 < 2500, 'bounded');
  assert.equal(r.summary.failed, 1);
  assert.match(mapping(s.id, url('/slow.png')).last_error, /did not respond in time/);
  assert.ok(fieldRow(s.id, 'ok').content_id, 'the other field still got its image');
});

test('only fields a slide binds as an image are fetched; other URL-looking values are left alone', async () => {
  allow();
  const s = source(['photo']);
  const before = hits['/b.png'] || 0;
  await images.syncImages(s.row(), { photo: url('/a.png'), website: url('/b.png'), name: 'Concert' });
  assert.equal(hits['/b.png'] || 0, before);
  assert.ok(fieldRow(s.id, 'photo').content_id);
  assert.equal(fieldRow(s.id, 'website'), null);
});

/* ================================ managed items ================================ */

test('a good image becomes a library item: tagged, owned for the quota, served locally', async () => {
  allow();
  const s = source(['photo']);
  const r = await images.syncImages(s.row(), { photo: url('/u/t8.png') });
  assert.deepEqual(r.changedFields, ['photo']);
  const c = content(fieldRow(s.id, 'photo').content_id);
  assert.equal(c.workspace_id, WS);
  assert.equal(c.user_id, OWNER, 'counts against the organization owner\'s storage');
  assert.equal(c.mime_type, 'image/png');
  assert.match(c.filepath, /^[0-9a-f-]{36}\.png$/, 'a content-derived name, not the URL\'s');
  assert.deepEqual(JSON.parse(c.tags), ['data-source', `data-source:${s.slug}`]);
  assert.match(c.byte_digest, /^[0-9a-f]{64}$/);
  assert.equal(c.remote_url, null, 'never a remote item: players cache it');
  assert.ok(fs.existsSync(path.join(require('../config').contentDir, c.filepath)));
  assert.equal(status(s.id).images, 1);
});

test('dedupe: one URL in two fields is one fetch and one item; another URL with the same bytes shares it', async () => {
  allow();
  const s = source(['a', 'b', 'c']);
  const before = hits['/a.png'] || 0;
  await images.syncImages(s.row(), { a: url('/a.png'), b: url('/a.png'), c: url('/a-copy.png') });
  assert.equal((hits['/a.png'] || 0) - before, 1);
  const ids = ['a', 'b', 'c'].map((f) => fieldRow(s.id, f).content_id);
  assert.equal(new Set(ids).size, 1, 'all three show one library item');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM content WHERE byte_digest = ? AND workspace_id = ?').get(crypto.createHash('sha256').update(RED).digest('hex'), WS).n >= 1, true);
});

test('changed bytes at the same URL: replaced in place, revision bumped, and no history kept outside the quota', async () => {
  allow();
  changing = png(6, 2, [1, 2, 250]);
  const s = source(['photo']);
  await images.syncImages(s.row(), { photo: url('/changing.png') });
  const id = fieldRow(s.id, 'photo').content_id;
  const c0 = content(id);
  await new Promise((r) => setTimeout(r, 1100));
  const next = png(6, 2, [250, 2, 1]);
  changing = next;
  const r = await images.syncImages(s.row(), { photo: url('/changing.png') });
  assert.deepEqual(r.changedFields, ['photo'], 'the slides showing it move');
  const c1 = content(id);
  assert.equal(c1.id, c0.id, 'same item');
  assert.notEqual(c1.filepath, c0.filepath, 'new bytes, new file: never written over in place');
  assert.ok(c1.updated_at > (c0.updated_at || c0.created_at), 'revision bumped, so every player re-caches it');
  assert.equal(c1.byte_digest, crypto.createHash('sha256').update(next).digest('hex'));
  // More changes: still one file, no .history copies, no revision rows (all would sit outside the quota).
  for (const colour of [[9, 8, 7], [7, 8, 9]]) {
    await new Promise((r) => setTimeout(r, 1100));
    changing = png(6, 2, colour);
    await images.syncImages(s.row(), { photo: url('/changing.png') });
  }
  const histDir = path.join(require('../config').contentDir, '.history', id);
  assert.equal(fs.existsSync(histDir) ? fs.readdirSync(histDir).length : 0, 0, 'nothing retained under .history');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM revisions WHERE resource_type = 'content' AND resource_id = ?").get(id).n, 0);
  assert.ok(!fs.existsSync(path.join(require('../config').contentDir, c0.filepath)), 'the old file is gone, not kept');
  const c3 = content(id);
  assert.ok(fs.existsSync(path.join(require('../config').contentDir, c3.filepath)));
  // Unchanged bytes: nothing replaced, nothing bumped.
  const r2 = await images.syncImages(s.row(), { photo: url('/changing.png') });
  assert.deepEqual(r2.changedFields, []);
  assert.equal(content(id).updated_at, c3.updated_at);
});

test('a 304 to the stored validators keeps the item without downloading it again', async () => {
  allow();
  const s = source(['photo']);
  await images.syncImages(s.row(), { photo: url('/etag.png') });
  const id = fieldRow(s.id, 'photo').content_id;
  assert.equal(mapping(s.id, url('/etag.png')).etag, '"v1"');
  const r = await images.syncImages(s.row(), { photo: url('/etag.png') });
  assert.equal(r.summary.unchanged, 1);
  assert.equal(fieldRow(s.id, 'photo').content_id, id);
});

test('failure keeps the last good image: a 500, then a new URL that is refused', async () => {
  allow();
  changing = GREEN;
  const s = source(['photo']);
  await images.syncImages(s.row(), { photo: url('/changing.png') });
  const good = fieldRow(s.id, 'photo').content_id;
  failing = true;
  const r = await images.syncImages(s.row(), { photo: url('/changing.png') });
  assert.equal(r.summary.failed, 1);
  assert.equal(fieldRow(s.id, 'photo').content_id, good, 'still the last good one');
  assert.deepEqual(r.changedFields, []);
  assert.match(status(s.id).errors[0], /HTTP 500/);
  const r2 = await images.syncImages(s.row(), { photo: 'http://169.254.169.254/x.png' });
  assert.equal(r2.summary.failed, 1);
  assert.equal(fieldRow(s.id, 'photo').content_id, good, 'a refused new address keeps the old picture too');
  // An empty value is the data saying "no picture": the field clears.
  const r3 = await images.syncImages(s.row(), { photo: '' });
  assert.equal(fieldRow(s.id, 'photo'), null);
  assert.deepEqual(r3.changedFields, ['photo']);
});

test('a failing URL backs off instead of being fetched on every sync', async () => {
  allow();
  images.LIMITS.retryBaseSec = 3600;
  failing = true;
  const s = source(['photo']);
  const h0 = hits['/changing.png'] || 0;
  await images.syncImages(s.row(), { photo: url('/changing.png') });
  await images.syncImages(s.row(), { photo: url('/changing.png') });
  await images.syncImages(s.row(), { photo: url('/changing.png') });
  assert.equal((hits['/changing.png'] || 0) - h0, 1);
});

test('limits: distinct URLs per sync, and fetches per source per hour', async () => {
  allow();
  images.LIMITS.urlsPerSync = 2;
  const s = source(['a', 'b', 'c']);
  const r = await images.syncImages(s.row(), { a: url('/a.png?1'), b: url('/a.png?2'), c: url('/a.png?3') });
  assert.equal(r.summary.skipped, 1);
  assert.match(r.summary.errors.join(' '), /only the first 2 are fetched/);
  images._reset();
  Object.assign(images.LIMITS, { urlsPerSync: 50, perSourcePerHour: 1 });
  const t = source(['a', 'b']);
  const r2 = await images.syncImages(t.row(), { a: url('/b.png?1'), b: url('/b.png?2') });
  assert.equal(r2.summary.fetched, 1);
  assert.equal(r2.summary.rate_limited, true);
  images.LIMITS.perSourcePerHour = DEFAULTS.perSourcePerHour;
  images._reset();
  for (let i = 0; i < DEFAULTS.globalPerMinute; i++) images.takeBudget('other-' + i);
  assert.equal(images.takeBudget('one-more'), false, 'the process-wide per-minute budget holds');
});

test('quota: no storage left refuses the download before it starts', async () => {
  allow();
  const sub = require('../middleware/subscription');
  const real = sub.storageRoomBytes;
  sub.storageRoomBytes = () => 0;
  try {
    const s = source(['photo']);
    const h0 = hits['/b.png'] || 0;
    const r = await images.syncImages(s.row(), { photo: url('/b.png?quota') });
    assert.equal(r.summary.failed, 1);
    assert.match(mapping(s.id, url('/b.png?quota')).last_error, /storage/i);
    assert.equal((hits['/b.png'] || 0) - h0, 0);
  } finally { sub.storageRoomBytes = real; }
});

test('cleanup: an image no field shows is removed after the grace period, unless something else uses it', async () => {
  allow();
  const s = source(['photo']);
  await images.syncImages(s.row(), { photo: url('/u/t16-old.png') });
  const oldId = fieldRow(s.id, 'photo').content_id;
  // Make the item unique (its own bytes), so it is not shared with the dedupe tests' items.
  changing = png(6, 6, [9, 9, 9]);
  await images.syncImages(s.row(), { photo: url('/changing.png?new') });
  const newId = fieldRow(s.id, 'photo').content_id;
  assert.notEqual(newId, oldId);
  const t = source(['photo']);
  changing = png(7, 7, [1, 2, 3]);
  await images.syncImages(t.row(), { photo: url('/changing.png?kept') });
  const keptId = fieldRow(t.id, 'photo').content_id;
  db.prepare("INSERT INTO playlists (id, user_id, workspace_id, name) VALUES ('pl-940', ?, ?, 'P')").run(OWNER, WS);
  db.prepare("INSERT INTO playlist_items (playlist_id, content_id, sort_order) VALUES ('pl-940', ?, 0)").run(keptId);
  // A third image is only a corporate slot's fallback: the library's own reference list keeps it.
  const u = source(['photo']);
  changing = png(7, 3, [4, 5, 6]);
  await images.syncImages(u.row(), { photo: url('/changing.png?corp') });
  const corpId = fieldRow(u.id, 'photo').content_id;
  db.prepare("INSERT INTO corporate_slots (id, organization_id, playlist_id, name, fallback_content_id) VALUES ('cs-940', 'org-940', 'pl-940', 'Slot', ?)").run(corpId);
  db.prepare('DELETE FROM data_sources WHERE id = ?').run(u.id);
  // Not yet: inside the grace period (the deleted source's rows go at once; its item is kept, in use).
  images.sweep();
  assert.ok(content(corpId));
  // The old URL ages out; the other source is deleted.
  db.prepare('DELETE FROM data_sources WHERE id = ?').run(t.id);
  const later = Date.now() + (images.LIMITS.graceSec + 60) * 1000;
  // Re-seen now, so its current URL stays (same bytes as before: nothing replaced).
  changing = png(6, 6, [9, 9, 9]);
  await images.syncImages(s.row(), { photo: url('/changing.png?new') });
  db.prepare('UPDATE data_source_images SET last_seen_at = ? WHERE data_source_id = ? AND url_hash = ?').run(Math.floor(later / 1000), s.id, images.urlHash(url('/changing.png?new')));
  const out = images.sweep({ now: later });
  assert.ok(out.deleted >= 1, JSON.stringify(out));
  assert.equal(content(oldId), null, 'the unused old image is gone');
  assert.ok(content(newId), 'the one a field shows stays');
  assert.ok(content(keptId), 'one a playlist uses stays, as an ordinary library item');
  assert.ok(content(corpId), 'one a corporate slot falls back to stays too');
  assert.equal(mapping(t.id, url('/changing.png?kept')), null, 'its deleted source\'s rows are forgotten');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM data_source_image_fields WHERE data_source_id = ?').get(t.id).n, 0);
});

/* ================================ schema ================================ */

test('schema: content_ds / background_ds are kept only as exactly one valid tag, on photo and lettering', () => {
  const tpl = (els, extra = {}) => ({ elements: els, ...extra });
  const el = (kind, content_ds) => ({ slot: 's' + kind, kind, box: { x: 1, y: 1, w: 10, h: 10 }, content_ds });
  // Through normalizeDeck, exactly as a save stores it.
  const save = (t) => deck.normalizeDeck({ slides: [{ id: 'a', name: 'A', dwell_sec: 5, template: t, fields: {} }] }).slides[0].template;
  const good = save(tpl([el('image', '{{ds:events.row1_photo}}'), el('lettering', '{{ds:events.logo}}')], { background_ds: '{{ds:Events.row1_bg}}' }));
  assert.equal(good.elements[0].content_ds, '{{ds:events.row1_photo}}');
  assert.equal(good.elements[1].content_ds, '{{ds:events.logo}}');
  assert.equal(good.background_ds, '{{ds:Events.row1_bg}}');
  for (const bad of ['{{ds:events.photo}} ', 'x{{ds:events.photo}}', '{{ds:events.photo}}{{ds:events.b}}', '{{ds:ev ents.photo}}',
    '{{ds:events.ph-oto}}', 'javascript:alert(1)', 'https://cdn.example/a.jpg', { ds: 'events.photo' }, ['{{ds:events.photo}}'], 42,
    `{{ds:${'a'.repeat(65)}.photo}}`, '{{ds:events.photo}}"><script>']) {
    const t = save(tpl([el('image', bad)], { background_ds: bad }));
    assert.equal(t.elements[0].content_ds, undefined, JSON.stringify(bad));
    assert.equal(t.background_ds, undefined, JSON.stringify(bad));
  }
  const text = save(tpl([el('head', '{{ds:events.photo}}'), el('video', '{{ds:events.clip}}')]));
  assert.equal(text.elements[0].content_ds, undefined, 'not on a text element');
  assert.equal(text.elements[1].content_ds, undefined, 'not on a video (images only)');
  // A slide without a binding keeps its exact stored shape: no new keys at all.
  const plain = save(tpl([{ slot: 'p', kind: 'image', box: { x: 1, y: 1, w: 10, h: 10 }, content_id: 'c1' }], { background_content_id: 'bg' }));
  assert.ok(!('content_ds' in plain.elements[0]) && !('background_ds' in plain));
});

/* ================================ render + widget_media ================================ */

test('render: the binding resolves to the downloaded item; a slide without one renders byte for byte as before', async () => {
  allow();
  const s = source(['photo']);
  await images.syncImages(s.row(), { photo: url('/b.png?render') });
  const id = fieldRow(s.id, 'photo').content_id;
  const c = content(id);
  const { renderWidgetHtml } = require('../routes/widgets');
  const resolveImage = (cid) => { const r = db.prepare('SELECT filepath FROM content WHERE id = ? AND workspace_id = ?').get(cid, WS); return r ? `/uploads/content/${r.filepath}` : null; };
  const cfg = { template: { elements: [{ slot: 'p', kind: 'image', box: { x: 0, y: 0, w: 50, h: 50 }, content_ds: `{{ds:${s.slug}.photo}}` }], background_ds: `{{ds:${s.slug}.photo}}` }, fields: {} };
  const html = renderWidgetHtml('slide', cfg, { resolveImage, workspaceId: WS });
  assert.ok(html.includes(`/uploads/content/${c.filepath}`), 'the local copy');
  assert.ok(!html.includes(`127.0.0.1:${PORT}`), 'never the remote address');
  // Another workspace sees nothing of it.
  assert.ok(!renderWidgetHtml('slide', cfg, { resolveImage, workspaceId: 'ws-other' }).includes(c.filepath));
  // No binding: same object, same bytes.
  const plain = { template: { elements: [{ slot: 'h', kind: 'head', box: { x: 0, y: 0, w: 50 } }] }, fields: { h: 'Hello' } };
  assert.equal(images.applyToSlideConfig(plain, WS), plain);
  assert.equal(renderWidgetHtml('slide', plain, { resolveImage, workspaceId: WS }), slideRender.renderSlideHtml(plain, { resolveImage }));
  // Not fetched yet: the author's fallback photo.
  const fb = { template: { elements: [{ slot: 'p', kind: 'image', box: { x: 0, y: 0, w: 50 }, content_id: id, content_ds: `{{ds:${s.slug}.nothing}}` }] }, fields: {} };
  assert.equal(images.applyToSlideConfig(fb, WS).template.elements[0].content_id, id);
});

test('widget_media lists the downloaded item, so players cache it offline like library media', async () => {
  allow();
  const s = source(['photo']);
  await images.syncImages(s.row(), { photo: url('/a.png?media') });
  const id = fieldRow(s.id, 'photo').content_id;
  const media = slideMediaFor(db, db.prepare('SELECT config FROM widgets WHERE id = ?').get(s.wid).config, WS);
  assert.deepEqual(media.map((m) => ({ ...m })), [{ content_id: id, filepath: content(id).filepath, content_rev: content(id).updated_at || content(id).created_at, mime_type: 'image/png' }]);
  assert.ok(!media.some((m) => m.remote_url), 'nothing for the player to fetch itself');
  const off = require('../lib/widget-offline').offlineOf(db, { widget_type: 'slide', config: db.prepare('SELECT config FROM widgets WHERE id = ?').get(s.wid).config, workspace_id: WS });
  assert.equal(off.offline, true);
  assert.equal(off.media[0].content_id, id);
});

test('XSS: a hostile field value never reaches the page; only the local file name does', async () => {
  allow();
  const s = source(['photo']);
  const evil = url('/a.png?"><script>alert(1)</script>&x=\');background:url(javascript:1)');
  await images.syncImages(s.row(), { photo: evil });
  const id = fieldRow(s.id, 'photo').content_id;
  const { renderWidgetHtml } = require('../routes/widgets');
  const resolveImage = (cid) => { const r = db.prepare('SELECT filepath FROM content WHERE id = ?').get(cid); return r ? `/uploads/content/${r.filepath}` : null; };
  const html = renderWidgetHtml('slide', { template: { elements: [{ slot: 'p', kind: 'image', box: { x: 0, y: 0, w: 50 }, content_ds: `{{ds:${s.slug}.photo}}` }], background_ds: `{{ds:${s.slug}.photo}}` }, fields: {} }, { resolveImage, workspaceId: WS });
  assert.ok(!html.includes('alert(1)'));
  assert.ok(!html.includes('javascript:'));
  assert.ok(html.includes(content(id).filepath));
  // The display name is cleaned too (it is shown in the library).
  assert.doesNotMatch(content(id).filename, /[<>"']/);
  // A tag smuggling markup is not a binding at all.
  assert.equal(images.parseBinding('{{ds:a.b}}"><img src=x onerror=alert(1)>'), null);
});

/* ================================ the sync path ================================ */

test('a data source sync fetches the bound images; an image change alone moves the slide', async () => {
  allow();
  const types = require('../lib/data-sources/builtin-types');
  const rest = require('../lib/data-sources/rest-resolver');
  let body = '';
  const realResolve = types.getBuiltinType('rest').resolve;
  types.getBuiltinType('rest').resolve = (cfg, ctx) => rest.resolveRest(cfg, { ...ctx, fetcher: async () => ({ text: body, contentType: 'application/json', status: 200 }) });
  try {
    const svc = require('../lib/data-sources/service');
    db.prepare("INSERT INTO data_sources (id, workspace_id, slug, name, type, config) VALUES ('ds-rest', ?, 'events', 'Events', 'rest', ?)")
      .run(WS, JSON.stringify({ url: 'https://cms.example/api/events', shape: 'table' }));
    db.prepare("INSERT INTO widgets (id, workspace_id, widget_type, name, config, updated_at) VALUES ('w-rest', ?, 'slide', 'S', ?, 100)")
      .run(WS, JSON.stringify({ template: { elements: [{ slot: 'n', kind: 'head', box: {} }], background_ds: '{{ds:events.row1_photo}}' }, fields: { n: '{{ds:events.row1_name}}' } }));
    changing = png(8, 8, [10, 20, 30]);
    body = JSON.stringify([{ name: 'Jazz night', photo: url('/changing.png?ev') }]);
    await svc.syncDataSource('ds-rest', true);
    const first = fieldRow('ds-rest', 'row1_photo');
    assert.ok(first && first.content_id, 'fetched during the sync');
    const rev0 = db.prepare("SELECT updated_at FROM widgets WHERE id = 'w-rest'").get().updated_at;
    await new Promise((r) => setTimeout(r, 1100));
    changing = png(8, 8, [200, 20, 30]);   // the CMS changed the picture, not the text or the URL
    const out = await svc.syncDataSource('ds-rest', true);
    assert.equal(out.changed, false, 'the data is identical');
    assert.equal(out.slides_updated, 1, 'but the slide showing the picture moves');
    assert.ok(db.prepare("SELECT updated_at FROM widgets WHERE id = 'w-rest'").get().updated_at > rev0);
    assert.equal(fieldRow('ds-rest', 'row1_photo').content_id, first.content_id, 'same item, replaced');
  } finally { types.getBuiltinType('rest').resolve = realResolve; }
});

/* ================================ fairness ================================ */

const WS_B = 'ws-940-b';   // the victim: another organization
function orgWithWorkspaces(org, n) {
  const owner = 'u-' + org;
  if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(owner)) db.prepare("INSERT INTO users (id, email, password_hash, role) VALUES (?, ?, 'x', 'user')").run(owner, owner + '@t.local');
  if (!db.prepare('SELECT 1 FROM organizations WHERE id = ?').get(org)) db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(org, org, owner);
  const out = [];
  for (let i = 0; i < n; i++) {
    const ws = `${org}-ws${i}`;
    if (!db.prepare('SELECT 1 FROM workspaces WHERE id = ?').get(ws)) db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(ws, org, ws);
    out.push(ws);
  }
  return out;
}
function victimWorkspace() {
  orgWithWorkspaces('org-940-b', 0);
  if (!db.prepare('SELECT 1 FROM workspaces WHERE id = ?').get(WS_B)) db.prepare("INSERT INTO workspaces (id, organization_id, name) VALUES (?, 'org-940-b', 'B')").run(WS_B);
  return WS_B;
}
function sourceIn(ws, fields) {
  const id = `ds-${++seq}`;
  const slug = `cms${seq}`;
  db.prepare("INSERT INTO data_sources (id, workspace_id, slug, name, type, config) VALUES (?, ?, ?, ?, 'manual', '{}')").run(id, ws, slug, 'CMS ' + seq);
  db.prepare("INSERT INTO widgets (id, workspace_id, widget_type, name, config, updated_at) VALUES (?, ?, 'slide', 'S', ?, 100)")
    .run(`w-${id}`, ws, JSON.stringify({ template: { elements: fields.map((f, i) => ({ slot: `p${i}`, kind: 'image', box: {}, content_ds: `{{ds:${slug}.${f}}}` })) }, fields: {} }));
  return { id, row: () => db.prepare('SELECT * FROM data_sources WHERE id = ?').get(id) };
}

test('fairness is per ORGANIZATION: workspaces of one org share one tenant; an org-less workspace is its own', () => {
  const [w1, w2] = orgWithWorkspaces('org-940-t', 2);
  assert.equal(images.tenantOf(w1), 'org:org-940-t');
  assert.equal(images.tenantOf(w2), images.tenantOf(w1));
  assert.notEqual(images.tenantOf(victimWorkspace()), images.tenantOf(w1));
});

test('budget: one org burning refused URLs from 25 workspaces leaves another org its share', async () => {
  Object.assign(images.LIMITS, { perSourcePerHour: 10000, urlsPerSync: 500 });
  const wss = orgWithWorkspaces('org-940-greedy', 25);
  let failed = 0;
  for (const ws of wss) {
    const fields = Array.from({ length: 10 }, (_, i) => 'f' + i);
    const a = sourceIn(ws, fields);
    const r = await images.syncImages(a.row(), Object.fromEntries(fields.map((f, i) => [f, `http://10.9.${i}.1/x.png?n=${Math.random()}`])));
    failed += r.summary.failed;
  }
  assert.ok(failed <= images.LIMITS.perTenantPerMinute, `the org is charged as one tenant (${failed} attempts)`);
  allow();
  const b = sourceIn(victimWorkspace(), ['photo']);
  const rb = await images.syncImages(b.row(), { photo: url('/u/fair-b.png') });
  assert.equal(rb.summary.fetched, 1, 'the other org still fetches');
  assert.ok(fieldRow(b.id, 'photo').content_id);
});

test('budget: many attacker orgs stay under the global ceiling, and a victim org still gets its share', () => {
  const L = images.LIMITS;
  const fill = (n, now) => { for (let k = 0; k < n; k++) for (let i = 0; i < 500; i++) if (!images.takeBudget(`src-${k}`, `org:attacker-${k}`, now)) break; };
  // 15 attacker organizations (15 accounts) saturate everything they can.
  let now = Date.now();
  fill(15, now);
  assert.ok(images.budgetUsed(now) <= L.globalPerMinute, `total ${images.budgetUsed(now)} within the ceiling`);
  let got = 0;
  for (let i = 0; i < 50; i++) if (images.takeBudget('src-victim', 'org:victim', now)) got++;
  const share = Math.min(L.perTenantPerMinute, Math.floor((L.globalPerMinute - L.reservePerMinute) / 16));
  assert.ok(got >= Math.min(L.reserveFloor, share) && got >= 1, `victim got ${got} at once`);
  assert.ok(images.budgetUsed(now) <= L.globalPerMinute);
  // Far more attacker organizations: the ceiling still holds.
  images._reset();
  now = Date.now();
  fill(200, now);
  assert.ok(images.budgetUsed(now) <= L.globalPerMinute, `total ${images.budgetUsed(now)} within the ceiling with 200 orgs`);
  // And one org alone never takes more than its cap.
  images._reset();
  let solo = 0;
  for (let i = 0; i < 500; i++) if (images.takeBudget('src-solo', 'org:solo', now)) solo++;
  assert.equal(solo, L.perTenantPerMinute);
});

test('slots: one org\'s 20 slow workspaces hold one slot; another org is served within its budget', async () => {
  allow();
  Object.assign(images.LIMITS, { timeoutMs: 1500, idleTimeoutMs: 1500 });
  const wss = orgWithWorkspaces('org-940-slow', 20);
  const slow = wss.map((ws, i) => { const a = sourceIn(ws, ['s']); return images.syncImages(a.row(), { s: url(`/slow.png?org-${i}`) }); });
  await new Promise((r) => setTimeout(r, 100));
  const b = sourceIn(victimWorkspace(), ['photo']);
  const t0 = Date.now();
  const rb = await images.syncImages(b.row(), { photo: url('/u/fair-slots.png') });
  assert.ok(Date.now() - t0 < 1000, `the victim did not wait for the slow org (${Date.now() - t0} ms)`);
  assert.equal(rb.summary.fetched, 1);
  images.LIMITS.syncBudgetMs = 1;   // let the queued slow workspaces give up rather than run 20 x 1.5 s
  await Promise.all(slow);
});

test('waiting for a slot is bounded by the pass\'s time budget', async () => {
  allow();
  Object.assign(images.LIMITS, { concurrency: 1, timeoutMs: 2000, idleTimeoutMs: 2000 });
  const a = sourceIn(WS, ['s']);
  const hog = images.syncImages(a.row(), { s: url('/slow.png?hog') });
  await new Promise((r) => setTimeout(r, 100));
  images.LIMITS.syncBudgetMs = 300;
  const b = sourceIn(victimWorkspace(), ['photo']);
  const t0 = Date.now();
  const rb = await images.syncImages(b.row(), { photo: url('/u/bounded.png') });
  assert.ok(Date.now() - t0 < 1200, `gave up waiting at its deadline (${Date.now() - t0} ms)`);
  assert.equal(rb.summary.skipped, 1, 'fetched on a later pass instead');
  await hog;
});

test('quota: downloads in flight reserve their room, so concurrent ones cannot pass the limit together', async () => {
  allow();
  Object.assign(images.LIMITS, { perTenantConcurrency: 2, timeoutMs: 1500, idleTimeoutMs: 1500 });
  const sub = require('../middleware/subscription');
  const real = sub.storageRoomBytes;
  sub.storageRoomBytes = () => 50 * 1024;
  try {
    const a = sourceIn(WS, ['s']);
    const b = sourceIn(WS, ['photo']);
    const first = images.syncImages(a.row(), { s: url('/slow.png?quota') });
    await new Promise((r) => setTimeout(r, 100));
    const rb = await images.syncImages(b.row(), { photo: url('/u/quota-2.png') });
    assert.equal(rb.summary.failed, 1);
    assert.match(mapping(b.id, url('/u/quota-2.png')).last_error, /storage/i, 'the room is promised to the download in flight');
    await first;
  } finally { sub.storageRoomBytes = real; }
});

test('the text is stored before the image pass: a slow image host never delays it', async () => {
  allow();
  images.LIMITS.timeoutMs = 1500; images.LIMITS.idleTimeoutMs = 1500;
  const types = require('../lib/data-sources/builtin-types');
  const rest = require('../lib/data-sources/rest-resolver');
  const realResolve = types.getBuiltinType('rest').resolve;
  types.getBuiltinType('rest').resolve = (cfg, ctx) => rest.resolveRest(cfg, { ...ctx, fetcher: async () => ({ text: JSON.stringify([{ name: 'Late night', photo: url('/slow.png?text-first') }]), contentType: 'application/json', status: 200 }) });
  try {
    const svc = require('../lib/data-sources/service');
    db.prepare("INSERT INTO data_sources (id, workspace_id, slug, name, type, config) VALUES ('ds-slowimg', ?, 'slowimg', 'S', 'rest', ?)")
      .run(WS, JSON.stringify({ url: 'https://cms.example/api/x', shape: 'table' }));
    db.prepare("INSERT INTO widgets (id, workspace_id, widget_type, name, config, updated_at) VALUES ('w-slowimg', ?, 'slide', 'S', ?, 100)")
      .run(WS, JSON.stringify({ template: { elements: [], background_ds: '{{ds:slowimg.row1_photo}}' }, fields: {} }));
    const pending = svc.syncDataSource('ds-slowimg', true);
    await new Promise((r) => setTimeout(r, 300));
    const cached = db.prepare("SELECT cached_data FROM data_sources WHERE id = 'ds-slowimg'").get().cached_data;
    assert.match(String(cached), /Late night/, 'the words are stored while the picture is still downloading');
    await pending;
  } finally { types.getBuiltinType('rest').resolve = realResolve; }
});

/* ================================ scale-out ================================ */

test('scale-out: a copied workspace never fetches; the field rows replicate, the fetch ledger does not', async () => {
  allow();
  db.prepare("INSERT INTO workspaces (id, organization_id, name, origin_node_id) VALUES ('ws-copy', 'org-940', 'Copy', 'node-primary')").run();
  db.prepare("INSERT INTO data_sources (id, workspace_id, slug, name, type, config) VALUES ('ds-copy', 'ws-copy', 'events', 'E', 'manual', '{}')").run();
  db.prepare("INSERT INTO widgets (id, workspace_id, widget_type, name, config, updated_at) VALUES ('w-copy', 'ws-copy', 'slide', 'S', ?, 100)")
    .run(JSON.stringify({ template: { elements: [], background_ds: '{{ds:events.photo}}' }, fields: {} }));
  const h0 = hits['/a.png'] || 0;
  const r = await images.syncImages(db.prepare("SELECT * FROM data_sources WHERE id = 'ds-copy'").get(), { photo: url('/a.png?copy') });
  assert.equal(r, null);
  assert.equal((hits['/a.png'] || 0) - h0, 0);
  const replication = require('../lib/mesh/replication');
  const t = replication.TABLE_BY_NAME.data_source_image_fields;
  assert.ok(t && t.scope === 'workspace_id', 'what the renderer reads reaches a replica');
  assert.ok(replication.TABLES.findIndex((x) => x.table === 'data_sources') < replication.TABLES.findIndex((x) => x.table === 'data_source_image_fields'));
  assert.equal(replication.TABLE_BY_NAME.data_source_images, undefined, 'the fetch ledger stays on the fetching node');
  // The save-triggered pass is held to the same rule as the poller (service.js LOCAL_ROWS_SQL).
  assert.deepEqual(await images.runFor('ws-copy'), []);
  assert.equal((hits['/a.png'] || 0) - h0, 0);
  // The sweep never deletes a replicated row of a copied workspace (no second writer).
  db.prepare("INSERT INTO data_source_image_fields (data_source_id, field, workspace_id, content_id) VALUES ('gone-on-primary', 'photo', 'ws-copy', 'c-x')").run();
  images.sweep({ now: Date.now() + 10 * 86400 * 1000 });
  assert.ok(db.prepare("SELECT 1 FROM data_source_image_fields WHERE data_source_id = 'gone-on-primary'").get());
});

test('source guard: every outbound request in the feature goes through ssrf-guard guardedRequest', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'data-sources', 'images.js'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(src, /\bfetch\s*\(|https?\.request|https?\.get\(|require\(['"](?:node:)?https?['"]\)|axios|got\(/);
  assert.match(src, /require\('\.\.\/ssrf-guard'\)/);
  assert.match(src, /guardedRequest\(url,/);
  // No credential is forwarded to the image host.
  assert.doesNotMatch(src.slice(src.indexOf('async function fetchImage')), /Authorization|Cookie|auth_token/);
});

/* ================================ follow-ups to #1000 ================================ */

const digestOf = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
function withApproval(ws, fn) {
  db.prepare('UPDATE workspaces SET require_approval = 1 WHERE id = ?').run(ws);
  return Promise.resolve().then(fn).finally(() => db.prepare('UPDATE workspaces SET require_approval = 0 WHERE id = ?').run(ws));
}

test('"require approval" on: a changed picture at the same URL goes live (data, not authored), no draft', async () => {
  allow();
  changing = png(9, 2, [11, 22, 33]);
  const s = source(['photo']);
  await images.syncImages(s.row(), { photo: url('/changing.png?approval') });
  const id = fieldRow(s.id, 'photo').content_id;
  const c0 = content(id);
  await withApproval(WS, async () => {
    await new Promise((r) => setTimeout(r, 1100));
    const next = png(9, 2, [33, 22, 11]);
    changing = next;
    const r = await images.syncImages(s.row(), { photo: url('/changing.png?approval') });
    assert.deepEqual(r.changedFields, ['photo'], 'the slides showing it move');
    const c1 = content(id);
    assert.equal(c1.byte_digest, digestOf(next), 'the LIVE bytes are the new picture');
    assert.equal(c1.draft_json, null, 'no draft that nobody would see');
    assert.ok(c1.updated_at > (c0.updated_at || c0.created_at), 'revision bumped');
  });
});

test('a 304 never strands a pending change: a leftover byte draft makes the next pass fetch in full and go live', async () => {
  allow();
  versioned.etag = '"v1"'; versioned.bytes = png(4, 9, [1, 1, 200]);
  const s = source(['photo']);
  await images.syncImages(s.row(), { photo: url('/versioned.png') });
  const id = fieldRow(s.id, 'photo').content_id;
  assert.equal(mapping(s.id, url('/versioned.png')).etag, '"v1"');
  // The state #1000 could leave behind with approval on: the CMS's new bytes sat in a system draft
  // and their validators were stored, so every later pass got a 304 and the screens kept v1.
  await new Promise((r) => setTimeout(r, 1100));
  const v2 = png(4, 9, [200, 1, 1]);
  versioned.etag = '"v2"'; versioned.bytes = v2;
  const draftFile = `${crypto.randomUUID()}.png`;
  fs.writeFileSync(path.join(require('../config').contentDir, draftFile), v2);
  db.prepare('UPDATE content SET draft_json = ? WHERE id = ?').run(JSON.stringify({ filepath: draftFile, mime_type: 'image/png', byte_digest: digestOf(v2) }), id);
  db.prepare('UPDATE data_source_images SET etag = ? WHERE data_source_id = ? AND url_hash = ?').run('"v2"', s.id, images.urlHash(url('/versioned.png')));
  const r = await images.syncImages(s.row(), { photo: url('/versioned.png') });
  assert.deepEqual(r.changedFields, ['photo'], 'not a 304: fetched in full and replaced');
  const c = content(id);
  assert.equal(c.byte_digest, digestOf(v2), 'the screens get v2');
  assert.equal(c.draft_json, null, 'the stale draft is gone, so publishing it can never put an old picture back');
  assert.ok(!fs.existsSync(path.join(require('../config').contentDir, draftFile)), 'and its file with it');
  // From here on the validators are honest again: an unchanged URL is a 304.
  const r2 = await images.syncImages(s.row(), { photo: url('/versioned.png') });
  assert.deepEqual(r2.changedFields, []);
  assert.equal(r2.summary.unchanged, 1);
});

test('a 200 without validators replaces the stored ones (an old ETag never outlives the bytes it named)', async () => {
  allow();
  changing = png(3, 9, [5, 6, 7]);
  const s = source(['photo']);
  await images.syncImages(s.row(), { photo: url('/changing.png?validators') });
  db.prepare('UPDATE data_source_images SET etag = ? WHERE data_source_id = ? AND url_hash = ?').run('"stale"', s.id, images.urlHash(url('/changing.png?validators')));
  await images.syncImages(s.row(), { photo: url('/changing.png?validators') });
  assert.equal(mapping(s.id, url('/changing.png?validators')).etag, null);
});

test('a pass already running: the newer data runs once more when it ends, instead of waiting for the next poll', async () => {
  allow();
  Object.assign(images.LIMITS, { timeoutMs: 800, idleTimeoutMs: 800 });
  const s = source(['photo']);
  const first = images.syncImages(s.row(), { photo: url('/slow.png?busy') });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(images.isRunning(s.id), true);
  assert.equal(await images.syncImages(s.row(), { photo: url('/u/busy-newer.png') }), null, 'not two passes at once');
  await first;
  assert.equal(images.isRunning(s.id), true, 'the follow-up pass counts as running before it starts');
  assert.equal(status(s.id).running, true, 'and the card keeps saying so between the two passes');
  for (let i = 0; i < 100 && !(fieldRow(s.id, 'photo') && fieldRow(s.id, 'photo').content_id); i++) await new Promise((r) => setTimeout(r, 30));
  assert.ok(fieldRow(s.id, 'photo') && fieldRow(s.id, 'photo').content_id, 'the newer URL was fetched by the follow-up pass');
  assert.equal(mapping(s.id, url('/u/busy-newer.png')).status, 'ok');
});

test('"Sync now" answers once the text is stored; the image pass runs in the background with a status', async () => {
  allow();
  // The slow image takes the whole timeout, far longer than the answer may: headroom for a busy CI.
  Object.assign(images.LIMITS, { timeoutMs: 6000, idleTimeoutMs: 6000 });
  const types = require('../lib/data-sources/builtin-types');
  const rest = require('../lib/data-sources/rest-resolver');
  const realResolve = types.getBuiltinType('rest').resolve;
  types.getBuiltinType('rest').resolve = (cfg, ctx) => rest.resolveRest(cfg, { ...ctx, fetcher: async () => ({ text: JSON.stringify([{ name: 'Gig', photo: url('/slow.png?sync-now') }]), contentType: 'application/json', status: 200 }) });
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/api/data-sources', (req, _res, next) => { req.workspaceId = WS; req.orgRole = 'org_owner'; req.user = { id: OWNER }; next(); }, require('../routes/data-sources'));
  const srv = app.listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  try {
    db.prepare("INSERT INTO data_sources (id, workspace_id, slug, name, type, config) VALUES ('ds-syncnow', ?, 'syncnow', 'S', 'rest', ?)")
      .run(WS, JSON.stringify({ url: 'https://cms.example/api/x', shape: 'table' }));
    db.prepare("INSERT INTO widgets (id, workspace_id, widget_type, name, config, updated_at) VALUES ('w-syncnow', ?, 'slide', 'S', ?, 100)")
      .run(WS, JSON.stringify({ template: { elements: [], background_ds: '{{ds:syncnow.row1_photo}}' }, fields: {} }));
    const t0 = Date.now();
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/data-sources/ds-syncnow/refresh`, { method: 'POST' });
    const body = await r.json();
    assert.equal(r.status, 200);
    assert.ok(Date.now() - t0 < 3000, `answered long before the slow image (${Date.now() - t0} ms)`);
    assert.equal(body.images_pending, true);
    assert.match(JSON.stringify(body.data), /Gig/, 'the text is in the answer');
    assert.equal(images.isRunning('ds-syncnow'), true, 'the image pass is still going');
    const listed = await (await fetch(`http://127.0.0.1:${srv.address().port}/api/data-sources/ds-syncnow`)).json();
    assert.equal(listed.image_status.running, true, 'the card can say so');
    for (let i = 0; i < 400 && images.isRunning('ds-syncnow'); i++) await new Promise((res) => setTimeout(res, 25));
    assert.equal(images.isRunning('ds-syncnow'), false);
    assert.equal(status('ds-syncnow').running, undefined, 'the mark clears when the pass ends');
    assert.equal(status('ds-syncnow').failed, 1);
    // A source with no image binding answers as before: nothing pending.
    db.prepare("INSERT INTO data_sources (id, workspace_id, slug, name, type, config) VALUES ('ds-syncnow2', ?, 'syncnow2', 'S', 'rest', ?)")
      .run(WS, JSON.stringify({ url: 'https://cms.example/api/y', shape: 'table' }));
    const r2 = await (await fetch(`http://127.0.0.1:${srv.address().port}/api/data-sources/ds-syncnow2/refresh`, { method: 'POST' })).json();
    assert.equal(r2.images_pending, false);
    // A running mark left by a restart mid-pass is not shown for ever.
    db.prepare("UPDATE data_sources SET image_status = ? WHERE id = 'ds-syncnow'").run(JSON.stringify({ fields: 1, images: 0, running: true, started_at: 1000 }));
    const stale = await (await fetch(`http://127.0.0.1:${srv.address().port}/api/data-sources/ds-syncnow`)).json();
    assert.equal(stale.image_status.running, undefined);
  } finally {
    types.getBuiltinType('rest').resolve = realResolve;
    srv.closeAllConnections?.(); srv.close();
  }
});

test('a slide revision preview resolves its data-source image in the widget\'s workspace', async () => {
  allow();
  const s = source(['photo']);
  await images.syncImages(s.row(), { photo: url('/u/rev-preview.png') });
  const id = fieldRow(s.id, 'photo').content_id;
  const revisions = require('../lib/revisions');
  const rev = revisions.recordCurrent(db, 'widget', s.wid, { actor: { userId: OWNER, kind: 'user' }, summary: 't', force: true });
  assert.ok(rev && rev.id, 'a revision to render');
  const express = require('express');
  const app = express();
  app.use('/api/revisions', (req, _res, next) => { req.workspaceId = WS; req.orgRole = 'org_owner'; req.user = { id: OWNER }; next(); }, require('../routes/revisions'));
  const srv = app.listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  try {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/revisions/widget/${s.wid}/${rev.id}/render`);
    const html = await r.text();
    assert.equal(r.status, 200, html.slice(0, 300));
    assert.ok(html.includes(id), 'the bound picture, not the fallback, is in the preview');
  } finally { srv.closeAllConnections?.(); srv.close(); }
});

test('renaming a source rewrites slide deck documents too, image bindings included', () => {
  const slugRefs = require('../lib/data-sources/slug-refs');
  const s = source(['photo']);
  const doc = { slides: [{ template: { elements: [{ kind: 'image', content_ds: `{{ds:${s.slug}.photo}}` }], background_ds: `{{ds:${s.slug}.bg}}` }, fields: { h: `{{ds:${s.slug}.title}}` } }] };
  db.prepare('INSERT INTO slide_decks (id, workspace_id, user_id, name, doc, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 100, 100)').run('deck-rename', WS, OWNER, 'D', JSON.stringify(doc));
  db.prepare('INSERT INTO slide_decks (id, workspace_id, user_id, name, doc, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 100, 100)').run('deck-other-ws', WS_B, OWNER, 'D', JSON.stringify(doc));
  slugRefs.rewriteReferences(WS, s.slug, 'renamed');
  const after = db.prepare("SELECT doc, updated_at FROM slide_decks WHERE id = 'deck-rename'").get();
  assert.doesNotMatch(after.doc, new RegExp(`\\{\\{ds:${s.slug}\\.`));
  assert.match(after.doc, /"content_ds":"\{\{ds:renamed\.photo\}\}"/);
  assert.match(after.doc, /"background_ds":"\{\{ds:renamed\.bg\}\}"/);
  assert.ok(after.updated_at > 100);
  assert.match(db.prepare("SELECT doc FROM slide_decks WHERE id = 'deck-other-ws'").get().doc, new RegExp(`\\{\\{ds:${s.slug}\\.`), 'another workspace is never touched');
});

test('#1012: a dozen attacker orgs on slow-drip hosts, pass after pass, cannot keep a victim org waiting past one download', async () => {
  allow();
  // Every URL here is on 127.0.0.1, so the per-host cap is opened: this is about organizations.
  Object.assign(images.LIMITS, { timeoutMs: 600, idleTimeoutMs: 600, perHostConcurrency: 10, retryBaseSec: 0, perSourcePerHour: 10000, perTenantPerMinute: 1000, globalPerMinute: 100000, reservePerMinute: 0 });
  let stop = false;
  const attackers = Array.from({ length: 12 }, (_, i) => {
    const [ws] = orgWithWorkspaces(`org-1012-att-${i}`, 1);
    const a = sourceIn(ws, ['s']);
    return (async () => { let n = 0; while (!stop) await images.syncImages(a.row(), { s: url(`/slow.png?att-${i}-${n++}`) }); })();
  });
  // Steady state: every attacker has held a slot (12 / 3 rounds of 600 ms) and keeps coming back.
  await new Promise((r) => setTimeout(r, 2900));
  assert.equal(images.slotStats().active, 3, 'every slot is held by an attacker');
  // Round-robin by turn: ~12 / 3 x 600 ms = 2.4 s, past this pass's 1.5 s budget, on every pass.
  images.LIMITS.syncBudgetMs = 1500;
  const b = sourceIn(victimWorkspace(), ['photo']);
  const t0 = Date.now();
  const rb = await images.syncImages(b.row(), { photo: url('/u/1012-victim.png') });
  const waited = Date.now() - t0;
  stop = true;
  images.LIMITS.syncBudgetMs = 1;
  await Promise.all(attackers);
  assert.equal(rb.summary.fetched, 1, `the victim's picture was fetched (${JSON.stringify(rb.summary)})`);
  // One download is 600 ms; round-robin was ~2.4 s. Headroom for a busy CI in between.
  assert.ok(waited < 1800, `within about one download (${waited} ms)`);
});

test('a PERSON\'s pending Replace on a managed item survives every pass, and the validators keep working', async () => {
  allow();
  versioned.etag = '"h1"'; versioned.bytes = png(5, 9, [40, 50, 60]);
  const s = source(['photo']);
  await images.syncImages(s.row(), { photo: url('/versioned.png?human') });
  const id = fieldRow(s.id, 'photo').content_id;
  const cfg = require('../config');
  await withApproval(WS, async () => {
    // PUT /api/content/:id/replace by an editor, held for approval (routes/content.js).
    const mine = png(5, 9, [1, 250, 1]);
    const part = path.join(cfg.contentDir, `${crypto.randomUUID()}.part`);
    fs.writeFileSync(part, mine);
    const out = await require('../lib/content-replace').replaceContentBytes({ content: content(id), file: { path: part, size: mine.length, originalname: 'mine.png' }, actor: { userId: OWNER, kind: 'user', label: 'ds940@t.local' } });
    assert.equal(out.status, 200);
    assert.equal(out.body.draft, true);
    const draft = JSON.parse(content(id).draft_json);
    assert.equal(draft.byte_digest, digestOf(mine));
    // An unchanged CMS answers 304 to the stored validators: they were not switched off.
    const h0 = hits['/versioned.png'] || 0;
    const r = await images.syncImages(s.row(), { photo: url('/versioned.png?human') });
    assert.equal((hits['/versioned.png'] || 0) - h0, 1);
    assert.equal(r.summary.unchanged, 1);
    assert.equal(JSON.parse(content(id).draft_json).byte_digest, digestOf(mine), 'still in the approval queue');
    assert.ok(fs.existsSync(path.join(cfg.contentDir, draft.filepath)), 'with its file');
    // The CMS changes the picture: live moves on, the person's draft still waits for its reviewer.
    await new Promise((res) => setTimeout(res, 1100));
    versioned.etag = '"h2"'; versioned.bytes = png(5, 9, [60, 50, 40]);
    const r2 = await images.syncImages(s.row(), { photo: url('/versioned.png?human') });
    assert.deepEqual(r2.changedFields, ['photo']);
    assert.equal(content(id).byte_digest, digestOf(versioned.bytes));
    assert.equal(JSON.parse(content(id).draft_json).byte_digest, digestOf(mine), 'never silently dropped');
  });
});

test('two "Sync now" in a row: the source stays in flight until the first one\'s background image pass ends', async () => {
  allow();
  Object.assign(images.LIMITS, { timeoutMs: 1200, idleTimeoutMs: 1200 });
  const types = require('../lib/data-sources/builtin-types');
  const rest = require('../lib/data-sources/rest-resolver');
  const svc = require('../lib/data-sources/service');
  const realResolve = types.getBuiltinType('rest').resolve;
  types.getBuiltinType('rest').resolve = (cfg, ctx) => rest.resolveRest(cfg, { ...ctx, fetcher: async () => ({ text: JSON.stringify([{ photo: url('/slow.png?twice') }]), contentType: 'application/json', status: 200 }) });
  try {
    db.prepare("INSERT INTO data_sources (id, workspace_id, slug, name, type, config) VALUES ('ds-twice', ?, 'twice', 'S', 'rest', ?)")
      .run(WS, JSON.stringify({ url: 'https://cms.example/api/t', shape: 'table' }));
    db.prepare("INSERT INTO widgets (id, workspace_id, widget_type, name, config, updated_at) VALUES ('w-twice', ?, 'slide', 'S', ?, 100)")
      .run(WS, JSON.stringify({ template: { elements: [], background_ds: '{{ds:twice.row1_photo}}' }, fields: {} }));
    const a = await svc.syncDataSource('ds-twice', true, { imagesInBackground: true });
    const b = await svc.syncDataSource('ds-twice', true, { imagesInBackground: true });
    assert.equal(a.images_pending, true);
    assert.equal(b.images_pending, true);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(images.isRunning('ds-twice'), true);
    assert.equal(svc.isInFlight('ds-twice'), true, 'the second sync ending did not clear the first one\'s mark');
    images.LIMITS.syncBudgetMs = 1;   // the follow-up pass gives up at once
    for (let i = 0; i < 200 && (images.isRunning('ds-twice') || svc.isInFlight('ds-twice')); i++) await new Promise((r) => setTimeout(r, 25));
    assert.equal(svc.isInFlight('ds-twice'), false);
  } finally { types.getBuiltinType('rest').resolve = realResolve; }
});

test('the per-host key: lowercase hostname, trailing dot stripped', () => {
  assert.equal(images.hostOf('https://CDN.Example./a.png'), 'cdn.example');
  assert.equal(images.hostOf('https://cdn.example:8443/a.png'), 'cdn.example');
  assert.equal(images.hostOf('not a url'), '');
});
