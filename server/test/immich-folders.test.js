'use strict';

/*
 * Immich album sync (lib/immich.js, lib/cloud-folders.js provider 'immich', routes/m365.js
 * /immich/albums and /folders), against a fake Immich HTTP server on 127.0.0.1.
 *
 * The fake server is on loopback, which lib/ssrf-guard.js refuses by default. The tests open it the
 * way an operator opens a LAN Immich, OUTBOUND_ALLOW_HOSTS=127.0.0.1 (the pattern of
 * news-feed-e2e.test.js and alert-channels.test.js), and take it away again for the SSRF tests.
 *
 * What has to hold:
 *   - the API key is stored encrypted, sent to Immich as x-api-key, and never returned by any API
 *     response (has_api_key only); only org owners/admins list albums, add one, or change the key
 *   - an album syncs its photos and videos (RAW and trashed/hidden assets are not synced); a changed
 *     asset replaces its item in place, one taken out of the album leaves
 *   - an album answer without assets is listed through the paged search API
 *   - a refused key, a deleted album, or an address the guard refuses fails the sync and removes nothing
 *   - redirects are not followed (the key never travels to another address)
 *   - MAX_FILE_SIZE and the per-folder file cap are respected
 */

const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const zlib = require('node:zlib');
const http = require('node:http');
const crypto = require('node:crypto');
process.env.DATA_DIR = path.join(os.tmpdir(), 'st-immich-' + crypto.randomBytes(4).toString('hex'));
process.env.SELF_HOSTED = 'true';
process.env.NODE_ENV = 'test';
delete process.env.OUTBOUND_ALLOW_PRIVATE;
process.env.OUTBOUND_ALLOW_HOSTS = '127.0.0.1';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { db } = require('../db/database');
const config = require('../config');
const { requireAuth, generateToken } = require('../middleware/auth');
const { resolveTenancy } = require('../lib/tenancy');
const immich = require('../lib/immich');
const folders = require('../lib/cloud-folders');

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
const mp4 = () => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(12)]);
const sha1 = (b) => crypto.createHash('sha1').update(b).digest('base64');
const uuid = () => crypto.randomUUID();

/* ── the fake Immich ───────────────────────────────────────────────────────────────────── */
let KEY = 'immich-key-' + crypto.randomBytes(16).toString('hex');
const OTHER_KEY = 'immich-other-' + crypto.randomBytes(16).toString('hex');
const ALBUM = uuid();
const OTHER_ALBUM = uuid();
const SHARED_ALBUM = uuid();   // owned by someone else, shared with the key's user
const ID = { a: uuid(), b: uuid(), raw: uuid(), trashed: uuid(), hidden: uuid(), c: uuid(), d: uuid() };
let assets;         // id -> asset (+ bytes)
let albumAssets;    // ordered ids in ALBUM
let mode = 'inline';   // 'inline': the album answer carries assets; 'omit': only the search API does
let searchFails = false;
let searchDrops = 0;   // the search leaves out this many of the album's assets (archived ones, on some versions)
let redirectTo = null;
let sharedStatus = 200;   // GET /api/albums?shared=true answers this (400: an older or stricter server)
let countOverride = null; // the album's assetCount, when set (a large album)
let sharedListsAll = false;   // Immich 3: ?shared=true answers every album the user can see, owned ones too
let previewStatus = 200;      // GET /api/assets/{id}/thumbnail answers this (403: a key without asset.view)
// Immich's converted copies of a HEIC photo, made with sharp in before(). Like Immich 3.4.2: with
// "Full-size image" off (or not regenerated), size=fullsize is a 302 to size=preview.
const copies = { preview: null, previewWebp: null, fullsize: null };
let previewType = 'image/jpeg';
let fullsizeOn = false;
let fullsizeGetRedirects = false;
let dropHeads = false;              // HEAD requests get their connection dropped   // the HEAD says 200, the GET redirects (the setting turned off meanwhile)
const seen = { keys: new Set(), paths: [] };

function resetAlbum() {
  const a = png(4, 3, [255, 0, 0]);
  const b = mp4();
  assets = {
    [ID.a]: { name: 'b-kitchen.png', type: 'IMAGE', mime: 'image/png', bytes: a },
    [ID.b]: { name: 'a-party.mp4', type: 'VIDEO', mime: 'video/mp4', bytes: b },
    [ID.raw]: { name: 'IMG_0001.DNG', type: 'IMAGE', mime: 'image/x-adobe-dng', bytes: Buffer.from('raw') },
    [ID.trashed]: { name: 'trashed.png', type: 'IMAGE', mime: 'image/png', bytes: png(2, 2, [1, 1, 1]), isTrashed: true },
    [ID.hidden]: { name: 'live-motion.mov', type: 'VIDEO', mime: 'video/quicktime', bytes: mp4(), visibility: 'hidden' },
  };
  albumAssets = [ID.a, ID.b, ID.raw, ID.trashed, ID.hidden];
}
const dto = (id) => {
  const a = assets[id];
  return { id, type: a.type, originalFileName: a.name, originalMimeType: a.mime, checksum: sha1(a.bytes), isTrashed: !!a.isTrashed,
    isOffline: false, visibility: a.visibility || 'timeline', updatedAt: '2026-11-01T00:00:00.000Z',
    exifInfo: { fileSizeInByte: a.noSize ? null : a.bytes.length } };
};
const albumDto = (id, withAssets) => ({
  // Immich counts what is not in the trash.
  id, albumName: id === ALBUM ? 'Family wall' : id === SHARED_ALBUM ? 'Shared with me' : 'Holiday',
  assetCount: id === ALBUM ? (countOverride ?? albumAssets.filter((x) => !assets[x].isTrashed).length) : 0, shared: id !== ALBUM,
  ...(withAssets ? { assets: id === ALBUM ? albumAssets.map(dto) : [] } : {}),
});

const immichServer = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  seen.paths.push(`${req.method} ${u.pathname}${u.search}`);
  if (req.headers['x-api-key']) seen.keys.add(req.headers['x-api-key']);
  const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (redirectTo) { res.writeHead(302, { Location: redirectTo }); res.end(); return; }
  if (req.headers['x-api-key'] !== KEY) return json(401, { message: 'Invalid API key', statusCode: 401 });
  if (req.method === 'GET' && u.pathname === '/api/albums') {
    // Like Immich: without `shared` only the OWNED albums (OTHER_ALBUM is owned and shared out);
    // ?shared=true the shared ones, the user's own shared album included.
    if (u.searchParams.get('shared') === 'true') {
      if (sharedStatus !== 200) return json(sharedStatus, { message: 'Bad request' });
      return json(200, [...(sharedListsAll ? [albumDto(ALBUM, false)] : []), albumDto(OTHER_ALBUM, false), albumDto(SHARED_ALBUM, false)]);
    }
    return json(200, [albumDto(OTHER_ALBUM, false), albumDto(ALBUM, false), { id: 'not-a-uuid', albumName: 'x' }]);
  }
  const m = /^\/api\/albums\/([0-9a-f-]+)$/.exec(u.pathname);
  if (req.method === 'GET' && m) {
    if (m[1] !== ALBUM && m[1] !== OTHER_ALBUM) return json(400, { message: 'Not found or no album.read access' });
    return json(200, albumDto(m[1], mode === 'inline' && u.searchParams.get('withoutAssets') !== 'true'));
  }
  if (req.method === 'POST' && u.pathname === '/api/search/metadata') {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      if (searchFails) return json(404, { message: 'Cannot POST /api/search/metadata' });
      const q = JSON.parse(raw);
      assert.deepEqual(q.albumIds, [ALBUM]);
      // Two per page, whatever was asked, so paging is followed. Trashed assets are not returned by search.
      const ids = albumAssets.filter((id) => !assets[id].isTrashed).slice(0, albumAssets.filter((id) => !assets[id].isTrashed).length - searchDrops);
      const page = Number(q.page) || 1;
      const items = ids.slice((page - 1) * 2, page * 2).map(dto);
      json(200, { albums: { items: [], total: 0, count: 0, nextPage: null, facets: [] },
        assets: { items, total: ids.length, count: items.length, nextPage: page * 2 < ids.length ? String(page + 1) : null, facets: [] } });
    });
    return undefined;
  }
  const t = /^\/api\/assets\/([0-9a-f-]+)\/thumbnail$/.exec(u.pathname);
  const size = u.searchParams.get('size');
  if (req.method === 'HEAD' && dropHeads) { req.socket.destroy(); return undefined; }
  if ((req.method === 'GET' || req.method === 'HEAD') && t && assets[t[1]] && (size === 'preview' || size === 'fullsize')) {
    if (previewStatus !== 200) return json(previewStatus, { message: 'Missing required permission: asset.view' });
    if (size === 'fullsize' && (!fullsizeOn || (fullsizeGetRedirects && req.method === 'GET'))) {
      res.writeHead(302, { Location: `/api/assets/${t[1]}/thumbnail?size=preview`, 'Content-Type': 'text/plain' });
      res.end('Found. Redirecting');
      return undefined;
    }
    const [type, body] = size === 'fullsize' ? ['image/jpeg', copies.fullsize]
      : previewType === 'image/webp' ? ['image/webp', copies.previewWebp] : ['image/jpeg', copies.preview];
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': body.length });
    res.end(req.method === 'HEAD' ? undefined : body);
    return undefined;
  }
  const o = /^\/api\/assets\/([0-9a-f-]+)\/original$/.exec(u.pathname);
  if (req.method === 'GET' && o && assets[o[1]]) {
    res.writeHead(200, { 'Content-Type': assets[o[1]].mime });
    res.end(assets[o[1]].bytes);
    return undefined;
  }
  return json(404, { message: 'Not found' });
});
// A second server: a redirect must never reach it with the key.
const elsewhere = http.createServer((req, res) => { seen.elsewhere = (seen.elsewhere || 0) + 1; seen.elsewhereKey = req.headers['x-api-key'] || null; res.end('[]'); });

/* ── fixture ───────────────────────────────────────────────────────────────────────────── */
const O = 'o-im', WS = 'ws-im', ADMIN = 'u-im-admin', EDITOR = 'u-im-ed';
let server, base, IMMICH, ELSEWHERE;
const tok = {};
const responses = [];   // every API answer, checked for the key at the end
const call = (who, method, p, body) => fetch(`${base}/api/m365${p}`, {
  method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok[who]}`, 'X-Workspace-Id': WS },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
}).then(async (r) => { const text = await r.text(); responses.push(text); let b = null; try { b = JSON.parse(text); } catch { b = null; } return { status: r.status, body: b, text }; });

before(async () => {
  fs.mkdirSync(config.contentDir, { recursive: true });
  db.prepare("INSERT INTO users (id, email, password_hash, role) VALUES (?, 'imadmin@t.local', 'x', 'user'), (?, 'imed@t.local', 'x', 'user')").run(ADMIN, EDITOR);
  db.prepare('INSERT INTO organizations (id, name, owner_user_id) VALUES (?, ?, ?)').run(O, 'Home', ADMIN);
  db.prepare("INSERT INTO organization_members (organization_id, user_id, role) VALUES (?, ?, 'org_owner')").run(O, ADMIN);
  db.prepare('INSERT INTO workspaces (id, organization_id, name) VALUES (?, ?, ?)').run(WS, O, 'Kitchen');
  db.prepare("INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'workspace_admin'), (?, ?, 'workspace_editor')").run(WS, ADMIN, WS, EDITOR);
  for (const u of [ADMIN, EDITOR]) tok[u === ADMIN ? 'admin' : 'editor'] = generateToken(db.prepare('SELECT * FROM users WHERE id = ?').get(u), WS);
  resetAlbum();
  const sharp = require('sharp');
  const img = (w, h) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 80, b: 20 } } });
  copies.preview = await img(4, 3).jpeg().toBuffer();
  copies.previewWebp = await img(4, 3).webp().toBuffer();
  copies.fullsize = await img(16, 12).jpeg().toBuffer();
  for (const s of [immichServer, elsewhere]) { s.listen(0, '127.0.0.1'); await new Promise((r) => s.once('listening', r)); }
  IMMICH = `http://127.0.0.1:${immichServer.address().port}`;
  ELSEWHERE = `http://127.0.0.1:${elsewhere.address().port}`;
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/m365', requireAuth, resolveTenancy, require('../routes/m365'));
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  for (const s of [server, immichServer, elsewhere]) { try { s.close(); } catch { /* */ } }
  delete process.env.OUTBOUND_ALLOW_HOSTS;
});

let folderId, playlistId;
const LINK = () => `${IMMICH}/albums/${ALBUM}`;
const playlistNames = () => db.prepare(`SELECT c.filename FROM playlist_items pi JOIN content c ON c.id = pi.content_id
  WHERE pi.playlist_id = ? ORDER BY pi.sort_order`).all(playlistId).map((r) => r.filename);
const mappedCount = () => db.prepare('SELECT COUNT(*) n FROM cloud_folder_items WHERE folder_id = ?').get(folderId).n;
const waitSynced = async (id) => { for (let i = 0; i < 200 && !db.prepare('SELECT last_sync_at FROM cloud_folders WHERE id = ?').get(id).last_sync_at; i++) await new Promise((res) => setTimeout(res, 50)); };
const sync = () => folders.syncFolder(folderId, { trigger: 'manual' });

test('addresses and album links: http(s) only, no credentials in the URL, canonical album link', () => {
  assert.equal(immich.normaliseBase('https://photos.example.com/'), 'https://photos.example.com');
  assert.equal(immich.normaliseBase('http://immich.lan:2283/api'), 'http://immich.lan:2283');
  assert.equal(immich.normaliseBase(`http://immich.lan:2283/albums/${ALBUM}?x=1`), 'http://immich.lan:2283');
  assert.equal(immich.normaliseBase('https://example.com/immich/photos'), 'https://example.com/immich');
  for (const bad of ['ftp://immich.lan', 'file:///etc/passwd', 'https://user:pw@immich.lan', 'not a url', 'javascript:alert(1)']) {
    assert.throws(() => immich.normaliseBase(bad), immich.ImmichError, bad);
  }
  assert.equal(immich.validateShareUrl(`http://immich.lan:2283/albums/${ALBUM.toUpperCase()}/`), `http://immich.lan:2283/albums/${ALBUM}`);
  assert.throws(() => immich.validateShareUrl('http://immich.lan:2283/albums/../../api/users'), /Choose an album/);
  assert.throws(() => immich.validateApiKey(''), /Enter an Immich API key/);
  assert.throws(() => immich.validateApiKey('short'), /does not look like/);
  assert.throws(() => immich.validateApiKey('has a space in it 0123456789'), /does not look like/);
});

test('listing albums: org owners/admins only; a wrong key is Immich\'s refusal, not a sign-out', async () => {
  assert.equal((await call('editor', 'POST', '/immich/albums', { base_url: IMMICH, api_key: KEY })).status, 403);
  const wrong = await call('admin', 'POST', '/immich/albums', { base_url: IMMICH, api_key: OTHER_KEY });
  assert.equal(wrong.status, 400, 'never a 401 (the dashboard would sign the person out)');
  assert.match(wrong.body.error, /did not accept the API key/);
  const r = await call('admin', 'POST', '/immich/albums', { base_url: `${IMMICH}/`, api_key: KEY });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.body.base_url, IMMICH);
  assert.deepEqual(r.body.albums.map((a) => a.name), ['Family wall', 'Holiday', 'Shared with me'],
    'owned and shared albums by name, an album in both lists once; an id that is not a UUID is dropped');
  assert.equal(r.body.albums[0].id, ALBUM);
  assert.equal(r.body.albums[0].asset_count, 4);
  assert.equal(r.body.albums[0].shared, false);
  assert.equal(r.body.albums[2].id, SHARED_ALBUM, 'an album only shared with the user is listed');
  assert.equal(r.body.albums[2].shared, true);
  assert.equal(r.body.albums[1].shared, true);
  assert.ok(seen.keys.has(KEY), 'the key was sent as x-api-key');

  // A server that refuses ?shared=true still lists the owned albums.
  sharedStatus = 400;
  try {
    const old = await call('admin', 'POST', '/immich/albums', { base_url: IMMICH, api_key: KEY });
    assert.equal(old.status, 200, old.text);
    assert.deepEqual(old.body.albums.map((a) => a.name), ['Family wall', 'Holiday']);
  } finally { sharedStatus = 200; }
});

test('adding an album: the key is checked, stored encrypted, and the album syncs its photos and videos', async () => {
  assert.equal((await call('editor', 'POST', '/folders', { provider: 'immich', share_url: LINK(), api_key: KEY })).status, 403);
  assert.match((await call('admin', 'POST', '/folders', { provider: 'immich', share_url: LINK() })).body.error, /Enter an Immich API key/);
  assert.match((await call('admin', 'POST', '/folders', { provider: 'immich', share_url: LINK(), api_key: OTHER_KEY })).body.error, /did not accept/);
  const gone = await call('admin', 'POST', '/folders', { provider: 'immich', share_url: `${IMMICH}/albums/${uuid()}`, api_key: KEY });
  assert.equal(gone.status, 404);
  assert.match(gone.body.error, /could not find/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM cloud_folders WHERE provider = 'immich'").get().n, 0, 'nothing stored for a refused add');

  const r = await call('admin', 'POST', '/folders', { provider: 'immich', share_url: LINK(), api_key: `  ${KEY}  `, default_duration_sec: 7, include_subfolders: false });
  assert.equal(r.status, 201, r.text);
  folderId = r.body.id;
  assert.equal(r.body.provider, 'immich');
  assert.equal(r.body.name, 'Family wall');
  assert.equal(r.body.share_url, LINK());
  assert.equal(r.body.has_api_key, true);
  assert.ok(!('api_key_enc' in r.body) && !('api_key' in r.body));
  const row = db.prepare('SELECT * FROM cloud_folders WHERE id = ?').get(folderId);
  assert.equal(row.drive_id, IMMICH);
  assert.equal(row.item_id, ALBUM);
  assert.ok(row.api_key_enc && !row.api_key_enc.includes(KEY), 'stored encrypted');
  assert.equal(require('../lib/secretbox').decrypt(row.api_key_enc), KEY, 'trimmed, and decrypts to the key');
  assert.equal((await call('admin', 'POST', '/folders', { provider: 'immich', share_url: LINK(), api_key: KEY })).status, 409, 'the same album twice');

  await waitSynced(folderId);
  const done = db.prepare('SELECT * FROM cloud_folders WHERE id = ?').get(folderId);
  const s = JSON.parse(done.last_summary);
  assert.equal(done.last_status, 'ok', done.last_error || done.last_summary);
  assert.equal(s.added, 2, 'the photo and the video');
  assert.equal(s.skipped_other, 1, 'the RAW file is counted, not synced; trashed and hidden assets are not listed');
  playlistId = done.playlist_id;
  assert.deepEqual(playlistNames(), ['a-party.mp4', 'b-kitchen.png']);
  assert.match(db.prepare('SELECT name, description FROM playlists WHERE id = ?').get(playlistId).name, /\(Immich\)$/);
  assert.match(db.prepare('SELECT description FROM playlists WHERE id = ?').get(playlistId).description || '', /an Immich album/);
  const img = db.prepare("SELECT pi.duration_sec FROM playlist_items pi JOIN content c ON c.id = pi.content_id WHERE pi.playlist_id = ? AND c.filename = 'b-kitchen.png'").get(playlistId);
  assert.equal(img.duration_sec, 7);
});

test('a changed asset replaces its item in place; one taken out of the album leaves', async () => {
  const before = db.prepare('SELECT content_id FROM cloud_folder_items WHERE folder_id = ? AND remote_id = ?').get(folderId, ID.a).content_id;
  assets[ID.a] = { ...assets[ID.a], bytes: png(5, 5, [0, 255, 0]) };
  albumAssets = albumAssets.filter((id) => id !== ID.b);
  assets[ID.c] = { name: 'c-garden.png', type: 'IMAGE', mime: 'image/png', bytes: png(3, 3, [0, 0, 255]) };
  albumAssets.push(ID.c);
  const out = await sync();
  assert.equal(out.status, 'ok', out.error);
  assert.equal(out.summary.updated, 1);
  assert.equal(out.summary.removed, 1);
  assert.equal(out.summary.added, 1);
  assert.equal(db.prepare('SELECT content_id FROM cloud_folder_items WHERE folder_id = ? AND remote_id = ?').get(folderId, ID.a).content_id, before, 'same library item, new bytes');
  assert.deepEqual(playlistNames(), ['b-kitchen.png', 'c-garden.png']);
  const again = await sync();
  assert.equal(again.summary.unchanged, 2, 'nothing changed: nothing downloaded');
  assert.equal(again.summary.added + again.summary.updated + again.summary.removed, 0);
});

test('an album answer without assets is listed through the paged search API', async () => {
  mode = 'omit';
  seen.paths.length = 0;
  try {
    const out = await sync();
    assert.equal(out.status, 'ok', out.error);
    assert.equal(out.summary.unchanged, 2);
    assert.equal(out.summary.removed, 0);
    assert.equal(out.summary.listing_complete, true);
    assert.ok(seen.paths.filter((p) => p === 'POST /api/search/metadata').length >= 2, 'more than one page');

    // A search that finds fewer assets than the album counts cannot say one has gone.
    searchDrops = 1;
    const short = await sync();
    assert.equal(short.status, 'ok', short.error);
    assert.equal(short.summary.listing_complete, false);
    assert.match(short.summary.errors.join(' '), /listed 3 of the album's 4 items/, 'the summary says why nothing is removed');
    assert.equal(short.summary.removed, 0, 'nothing removed from a short search');
    searchDrops = 0;

    searchFails = true;
    const n = mappedCount();
    const bad = await sync();
    assert.equal(bad.status, 'error');
    assert.match(bad.error, /did not list the album's photos/);
    assert.equal(mappedCount(), n, 'nothing removed');
  } finally { mode = 'inline'; searchFails = false; searchDrops = 0; }
});

test('a large album is listed through the search without its full album answer; a short count pauses removals', async () => {
  countOverride = 1001;
  seen.paths.length = 0;
  try {
    const n = mappedCount();
    const out = await sync();
    assert.equal(out.status, 'ok', out.error);
    assert.ok(seen.paths.includes(`GET /api/albums/${ALBUM}?withoutAssets=true`), 'the count is asked first');
    assert.ok(!seen.paths.includes(`GET /api/albums/${ALBUM}`), 'the full album answer is never downloaded');
    assert.ok(seen.paths.includes('POST /api/search/metadata'));
    assert.equal(out.summary.unchanged, 2);
    // The search finds 4 of 1001 (archived items, say): nothing removed, and the summary says why.
    assert.equal(out.summary.listing_complete, false);
    assert.equal(out.summary.removed, 0);
    assert.equal(mappedCount(), n);
    assert.match(out.summary.errors.join(' '), /listed 4 of the album's 1001 items.*removals are paused/);
    assert.doesNotMatch(out.summary.errors.join(' '), /too large to list/);
  } finally { countOverride = null; }
  seen.paths.length = 0;
  const small = await sync();
  assert.equal(small.summary.listing_complete, true);
  assert.ok(seen.paths.includes(`GET /api/albums/${ALBUM}`), 'a small album is read with its assets');
});

test('a refused key or a deleted album fails the sync and removes nothing; a new key (admins only) fixes it', async () => {
  const names = playlistNames();
  const n = mappedCount();
  const oldKey = KEY;
  KEY = 'immich-rotated-' + crypto.randomBytes(16).toString('hex');   // the key was deleted in Immich
  try {
    const out = await sync();
    assert.equal(out.status, 'error');
    assert.match(out.error, /did not accept the API key/);
    assert.equal(mappedCount(), n);
    assert.deepEqual(playlistNames(), names, 'the playlist is untouched');

    assert.equal((await call('editor', 'PUT', `/folders/${folderId}`, { api_key: KEY })).status, 403, 'an editor cannot change the key');
    const wrong = await call('admin', 'PUT', `/folders/${folderId}`, { api_key: oldKey });
    assert.equal(wrong.status, 400);
    assert.match(wrong.body.error, /did not accept/);
    const ok = await call('admin', 'PUT', `/folders/${folderId}`, { api_key: KEY, interval_min: 30 });
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.body.has_api_key, true);
    assert.equal(ok.body.interval_min, 30);
    assert.equal(require('../lib/secretbox').decrypt(db.prepare('SELECT api_key_enc FROM cloud_folders WHERE id = ?').get(folderId).api_key_enc), KEY);
    assert.equal((await call('editor', 'PUT', `/folders/${folderId}`, { interval_min: 15 })).status, 200, 'other settings stay open to editors');
    assert.equal((await sync()).status, 'ok');
  } catch (e) { KEY = oldKey; throw e; }

  // The album deleted in Immich (or unshared from the key's user): an error, nothing leaves.
  db.prepare('UPDATE cloud_folders SET item_id = ? WHERE id = ?').run(uuid(), folderId);
  try {
    const out = await sync();
    assert.equal(out.status, 'error');
    assert.match(out.error, /could not find the album/);
    assert.equal(mappedCount(), n);
  } finally { db.prepare('UPDATE cloud_folders SET item_id = ? WHERE id = ?').run(ALBUM, folderId); }

  // An imported sync (the key is not exported) or one whose key cannot be decrypted.
  const enc = db.prepare('SELECT api_key_enc FROM cloud_folders WHERE id = ?').get(folderId).api_key_enc;
  try {
    db.prepare('UPDATE cloud_folders SET api_key_enc = NULL WHERE id = ?').run(folderId);
    let out = await sync();
    assert.match(out.error, /no Immich API key stored/);
    assert.equal((await call('admin', 'GET', '/folders')).body.find((f) => f.id === folderId).has_api_key, false);
    db.prepare('UPDATE cloud_folders SET api_key_enc = ? WHERE id = ?').run('bm90IGEgcmVhbCBjaXBoZXJ0ZXh0IGF0IGFsbCBubw==', folderId);
    out = await sync();
    assert.match(out.error, /could not be decrypted/);
    assert.equal(mappedCount(), n);
  } finally { db.prepare('UPDATE cloud_folders SET api_key_enc = ? WHERE id = ?').run(enc, folderId); }
});

test('SSRF: Immich on a private address only with OUTBOUND_ALLOW_*; metadata never; redirects not followed', async () => {
  const n = mappedCount();
  delete process.env.OUTBOUND_ALLOW_HOSTS;
  try {
    const before = seen.paths.length;
    const r = await call('admin', 'POST', '/immich/albums', { base_url: IMMICH, api_key: KEY });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /will not connect to that address/);
    assert.match(r.body.error, /OUTBOUND_ALLOW_HOSTS/, 'a self-hoster is told how to allow it');
    const add = await call('admin', 'POST', '/folders', { provider: 'immich', share_url: `${IMMICH}/albums/${OTHER_ALBUM}`, api_key: KEY });
    assert.equal(add.status, 400);
    const out = await sync();
    assert.equal(out.status, 'error');
    assert.match(out.error, /will not connect/);
    assert.equal(mappedCount(), n, 'nothing removed');
    assert.equal(seen.paths.length, before, 'the fake Immich was never reached');
  } finally { process.env.OUTBOUND_ALLOW_HOSTS = '127.0.0.1'; }

  process.env.OUTBOUND_ALLOW_PRIVATE = 'true';
  try {
    for (const meta of ['http://169.254.169.254', 'http://[::ffff:169.254.169.254]', 'http://0.0.0.0:2283']) {
      const r = await call('admin', 'POST', '/immich/albums', { base_url: meta, api_key: KEY });
      assert.equal(r.status, 400, meta);
      assert.match(r.body.error, /will not connect/, meta);
    }
  } finally { delete process.env.OUTBOUND_ALLOW_PRIVATE; }

  redirectTo = `${ELSEWHERE}/api/albums`;
  try {
    const r = await call('admin', 'POST', '/immich/albums', { base_url: IMMICH, api_key: KEY });
    assert.equal(r.status, 502);
    assert.match(r.body.error, /redirect/);
    const out = await sync();
    assert.equal(out.status, 'error');
    assert.match(out.error, /redirect/);
    assert.equal(seen.elsewhere || 0, 0, 'the redirect target was never contacted, so the key did not travel');
  } finally { redirectTo = null; }
  assert.equal((await sync()).status, 'ok');
});

test('MAX_FILE_SIZE and the per-folder file cap', async () => {
  const cap = config.maxFileSize;
  assets[ID.d] = { name: 'd-big.png', type: 'IMAGE', mime: 'image/png', bytes: png(40, 40, [9, 9, 9]) };
  albumAssets.push(ID.d);
  try {
    config.maxFileSize = 10;
    let out = await sync();
    assert.equal(out.status, 'partial');
    assert.equal(out.summary.skipped_too_large, 1, 'refused up front from the size Immich reports');
    assert.match(out.summary.errors.join(' '), /d-big\.png: larger than this server accepts/);
    // No size in the asset's EXIF: refused while downloading instead, and nothing is left behind.
    assets[ID.d].noSize = true;
    const parts = () => fs.readdirSync(config.contentDir).filter((f) => f.endsWith('.part')).length;
    const p0 = parts();
    out = await sync();
    assert.equal(out.summary.failed, 1);
    assert.match(out.summary.errors.join(' '), /larger than this server accepts/);
    assert.equal(parts(), p0, 'no .part left');
  } finally { config.maxFileSize = cap; delete assets[ID.d].noSize; }

  folders._setMaxFiles(2);
  try {
    const n = mappedCount();
    const out = await sync();
    assert.equal(out.summary.listing_complete, false);
    assert.equal(out.summary.removed, 0);
    assert.match(out.summary.errors.join(' '), /Only the first 2 media files/);
    assert.equal(mappedCount(), n, 'a cut-off listing removes nothing');
  } finally { folders._setMaxFiles(500); }
  assert.equal((await sync()).summary.added, 1);
});

test('the API key never appears in any API response, an export or a replica', async () => {
  for (const who of ['admin', 'editor']) {
    const r = await call(who, 'GET', '/folders');
    const f = r.body.find((x) => x.id === folderId);
    assert.equal(f.has_api_key, true);
  }
  await call('admin', 'POST', `/folders/${folderId}/sync`, {});
  await call('admin', 'PUT', `/folders/${folderId}`, { name: 'Kitchen wall' });
  const enc = db.prepare('SELECT api_key_enc FROM cloud_folders WHERE id = ?').get(folderId).api_key_enc;
  assert.ok(responses.length > 10);
  for (const text of responses) {
    assert.ok(!text.includes(KEY) && !text.includes(OTHER_KEY), 'a key in a response');
    assert.ok(!text.includes(enc) && !text.includes('api_key_enc'), 'the ciphertext in a response');
  }
  // Activity log rows of the sync carry no key either.
  const logs = db.prepare("SELECT details FROM activity_log WHERE action LIKE 'cloud_folder.%'").all().map((r) => r.details || '').join('\n');
  assert.ok(logs.length > 0 && !logs.includes(KEY) && !logs.includes(enc));
  const replication = require('../lib/mesh/replication');
  assert.ok(replication.BLOCKLIST.cloud_folders.includes('api_key_enc'));
  const { removed } = require('../lib/trust/export').exportableColumns(db, 'cloud_folders');
  assert.ok(removed.includes('api_key_enc'), 'dropped from trust exports');
});

test('the engine sends Immich albums to lib/immich, and the provider is offered everywhere', () => {
  assert.equal(folders.providerOf('immich'), immich);
  assert.ok(folders.offeredProviders().includes('immich'));
});

test('Immich 3 lists owned albums on ?shared=true too: an album is "shared" only by Immich\'s own flag', async () => {
  sharedListsAll = true;
  try {
    const r = await call('admin', 'POST', '/immich/albums', { base_url: IMMICH, api_key: KEY });
    assert.equal(r.status, 200, r.text);
    const own = r.body.albums.find((a) => a.id === ALBUM);
    assert.equal(own.shared, false, 'an album nobody else sees is not shared, whichever list it was on');
    assert.equal(r.body.albums.find((a) => a.id === SHARED_ALBUM).shared, true);
  } finally { sharedListsAll = false; }
});

test('errors a person can act on: not an Immich address, a name that does not resolve, metadata without a hint', async () => {
  const notImmich = await call('admin', 'POST', '/immich/albums', { base_url: `${IMMICH}/somewhere`, api_key: KEY });
  assert.equal(notImmich.status, 400);
  assert.match(notImmich.body.error, /does not answer like Immich/);
  const dns = await call('admin', 'POST', '/immich/albums', { base_url: 'http://immich-test-name.invalid:2283', api_key: KEY });
  assert.equal(dns.status, 400);
  assert.match(dns.body.error, /Could not find a server by that name/, 'a typing mistake is not called a private address');
  assert.doesNotMatch(dns.body.error, /OUTBOUND_ALLOW/);
  const meta = await call('admin', 'POST', '/immich/albums', { base_url: 'http://169.254.169.254', api_key: KEY });
  assert.equal(meta.status, 400);
  assert.match(meta.body.error, /will not connect to that address/);
  assert.doesNotMatch(meta.body.error, /OUTBOUND_ALLOW/, 'cloud metadata can never be allowed, so no hint that it could');
});

test('a HEIC photo is synced as Immich\'s JPEG preview, never as the original', async () => {
  const heicId = uuid();
  const heic = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.alloc(12)]);
  assets[heicId] = { name: 'IMG_0002.HEIC', type: 'IMAGE', mime: 'image/heic', bytes: heic };
  albumAssets.push(heicId);
  seen.paths.length = 0;
  try {
    previewStatus = 403;
    let out = await sync();
    assert.equal(out.summary.failed, 1, 'a key without asset.view: the photo is not synced');
    assert.match(out.summary.errors.join(' '), /IMG_0002\.jpg: .*asset\.view/);
    assert.ok(!seen.paths.some((p) => p.includes(`${heicId}/original`)), 'the HEIC original is never downloaded');

    previewStatus = 200;
    out = await sync();
    assert.equal(out.summary.added, 1, out.summary.errors.join(' '));
    const row = db.prepare('SELECT c.filename, c.mime_type FROM cloud_folder_items i JOIN content c ON c.id = i.content_id WHERE i.folder_id = ? AND i.remote_id = ?').get(folderId, heicId);
    assert.deepEqual({ ...row }, { filename: 'IMG_0002.jpg', mime_type: 'image/jpeg' });
    assert.ok(seen.paths.includes(`GET /api/assets/${heicId}/thumbnail?size=preview`));
    assert.ok(!seen.paths.some((p) => p.includes(`${heicId}/original`)));
    assert.equal((await sync()).summary.unchanged, mappedCount(), 'the next sync downloads nothing');
  } finally {
    previewStatus = 200;
    albumAssets = albumAssets.filter((id) => id !== heicId);
  }
  assert.equal((await sync()).summary.removed, 1);
});

test('HEIC: the full-size copy when Immich has one, else the preview; a redirect is never followed; one download per change', async () => {
  const heicId = uuid();
  assets[heicId] = { name: 'IMG_0003.heic', type: 'IMAGE', mime: 'image/heic', bytes: Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.alloc(16)]) };
  albumAssets.push(heicId);
  const item = () => db.prepare('SELECT i.tag, i.size, c.filename, c.mime_type, c.width FROM cloud_folder_items i JOIN content c ON c.id = i.content_id WHERE i.folder_id = ? AND i.remote_id = ?').get(folderId, heicId);
  const gets = (size) => seen.paths.filter((p) => p === `GET /api/assets/${heicId}/thumbnail?size=${size}`).length;
  const cap = config.maxFileSize;
  try {
    // "Full-size image" off: Immich redirects size=fullsize to the preview; the preview is synced.
    // The original HEIC is larger than the server's cap, but the copy is what is downloaded.
    config.maxFileSize = Math.max(copies.fullsize.length, copies.preview.length) + 10;
    assets[heicId].bytes = Buffer.concat([assets[heicId].bytes, Buffer.alloc(config.maxFileSize)]);
    seen.paths.length = 0;
    let out = await sync();
    assert.equal(out.summary.added, 1, out.summary.errors.join(' '));
    assert.equal(out.summary.skipped_too_large, 0, 'the HEIC original\'s size is not what is downloaded');
    let it = item();
    assert.match(it.tag, /:preview$/);
    assert.equal(it.filename, 'IMG_0003.jpg');
    assert.equal(it.width, 4);
    assert.equal(gets('fullsize'), 0, 'only a HEAD asks for the full-size copy, and its redirect is not followed');
    assert.ok(seen.paths.includes(`HEAD /api/assets/${heicId}/thumbnail?size=fullsize`));
    assert.ok(!seen.paths.some((p) => p.includes(`${heicId}/original`)));

    seen.paths.length = 0;
    out = await sync();
    assert.equal(out.summary.updated + out.summary.added, 0, 'nothing downloaded while the answer stays the same');
    assert.equal(gets('preview') + gets('fullsize'), 0);

    // Turned on (and regenerated): the item is replaced once by the full-size copy, then left alone.
    fullsizeOn = true;
    out = await sync();
    assert.equal(out.summary.updated, 1, out.summary.errors.join(' '));
    it = item();
    assert.match(it.tag, /:fullsize$/);
    assert.equal(it.width, 16);
    assert.equal(it.size, copies.fullsize.length, 'the copy\'s own size');
    seen.paths.length = 0;
    out = await sync();
    assert.equal(out.summary.updated + out.summary.added, 0);
    assert.equal(gets('fullsize'), 0);

    // The setting turned off between the listing and the download: the redirect is not followed.
    fullsizeGetRedirects = true;
    assets[heicId].bytes = Buffer.concat([assets[heicId].bytes, Buffer.from('changed')]);
    seen.paths.length = 0;
    out = await sync();
    assert.equal(out.summary.failed, 1);
    assert.match(out.summary.errors.join(' '), /no longer has a full-size copy/);
    assert.equal(gets('preview'), 0, 'the redirect to the preview was not followed');
    assert.ok(!seen.paths.some((p) => p.includes(`${heicId}/original`)));
    assert.match(item().tag, /:fullsize$/, 'the item keeps what it had');
  } finally {
    fullsizeOn = false; fullsizeGetRedirects = false; config.maxFileSize = cap;
  }
  // Off again: back to the preview, in WebP when Immich makes WebP previews, named for it.
  previewType = 'image/webp';
  try {
    const out = await sync();
    assert.equal(out.summary.updated, 1, out.summary.errors.join(' '));
    const it = item();
    assert.match(it.tag, /:preview$/);
    assert.equal(it.mime_type, 'image/webp');
    assert.equal(db.prepare('SELECT name FROM cloud_folder_items WHERE folder_id = ? AND remote_id = ?').get(folderId, heicId).name, 'IMG_0003.webp');
  } finally {
    previewType = 'image/jpeg';
    albumAssets = albumAssets.filter((id) => id !== heicId);
  }
  assert.equal((await sync()).summary.removed, 1);
});

test('HEIC: a copy that cannot be probed is left for the next sync, not removed', async () => {
  const heicId = uuid();
  assets[heicId] = { name: 'IMG_0004.HEIF', type: 'IMAGE', mime: 'image/heif', bytes: Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmif1'), Buffer.alloc(16)]) };
  albumAssets.push(heicId);
  try {
    assert.equal((await sync()).summary.added, 1);
    previewStatus = 500;
    const out = await sync();
    assert.equal(out.summary.removed + out.summary.failed + out.summary.updated, 0, 'a probe Immich could not answer changes nothing');
    assert.ok(db.prepare('SELECT 1 FROM cloud_folder_items WHERE folder_id = ? AND remote_id = ?').get(folderId, heicId));
    // Immich not answering the probe at all (a dropped connection): the same, and fast.
    previewStatus = 200;
    dropHeads = true;
    const t0 = Date.now();
    const down = await sync();
    assert.equal(down.summary.removed + down.summary.failed + down.summary.updated, 0);
    assert.ok(Date.now() - t0 < 5000);
  } finally {
    dropHeads = false;
    previewStatus = 200;
    albumAssets = albumAssets.filter((id) => id !== heicId);
  }
  assert.equal((await sync()).summary.removed, 1);
});
