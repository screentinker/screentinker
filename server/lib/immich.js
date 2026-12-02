'use strict';

/*
 * Immich (a self-hosted photo server) as a folder-sync provider for lib/cloud-folders.js: ONE ALBUM
 * is synced like a folder, so its photos and videos land in the content library and, optionally, a
 * playlist that follows the album. Same three calls as lib/m365.js and lib/gdrive.js
 * (resolveFolder, listFolder, downloadFile); everything else (change detection, removal only on a
 * complete listing, quotas, the 500-file cap, playlists) is the shared engine.
 *
 * Per SYNC, not per organization: each cloud_folders row with provider 'immich' carries
 *   drive_id     the Immich server's base URL ("https://photos.example.com", or "http://immich.lan:2283")
 *   item_id      the album id (a UUID)
 *   share_url    `${base}/albums/${id}`, the album's own page in Immich (no secret in it)
 *   api_key_enc  the API key, encrypted with lib/secretbox. Never returned by any API response (the
 *                folder answers has_api_key), on the mesh replication BLOCKLIST and redacted from
 *                trust exports (lib/secret-names.js matches `_enc`).
 *
 * Immich API used (sent with the `x-api-key` header):
 *   GET  /api/albums                      the albums the key's user owns (Immich 3 also answers the
 *                                         albums shared with them here)
 *   GET  /api/albums?shared=true          albums shared with them (and their own shared ones): both
 *                                         lists are merged by id, as the Immich web app does. An
 *                                         album's `shared` flag is Immich's own, not which list it was in
 *   GET  /api/albums/{id}?withoutAssets=true  the album's assetCount, first on every sync
 *   GET  /api/albums/{id}                 the album and its assets (AlbumResponseDto.assets), for an
 *                                         album of at most LARGE_ALBUM assets (Immich 3 answers no
 *                                         assets here, so the search below lists the album)
 *   POST /api/search/metadata             { albumIds: [id] }, paged: used for a larger album, or when
 *                                         the album answer carries no asset list, or fewer assets
 *                                         than assetCount
 *   GET  /api/assets/{id}/original        the original file's bytes
 *   HEAD /api/assets/{id}/thumbnail?size=fullsize  for a HEIC/HEIF photo only, on every sync: 200
 *                                         when Immich made a full-size JPEG/WebP copy of it (its
 *                                         Image settings, "Full-size image", off by default), a
 *                                         redirect to size=preview when it did not. The redirect is
 *                                         NEVER followed (it could point at the HEIC original).
 *   GET  /api/assets/{id}/thumbnail?size=fullsize|preview  that copy's bytes: no player's web view
 *                                         decodes HEIC, so the screens get the copy Immich already
 *                                         made, full size when there is one, else the preview (1440 px
 *                                         on the short side by default)
 * The key needs album.read, asset.read and asset.download (or "all"), plus asset.view for HEIC photos.
 * Every one of these goes only to the Immich address the sync was set up with.
 *
 * ⚠️ EVERY REQUEST GOES THROUGH lib/ssrf-guard.js guardedRequest. Immich usually runs on the LAN, which
 * the guard refuses unless the operator opened it with OUTBOUND_ALLOW_HOSTS / OUTBOUND_ALLOW_PRIVATE
 * (docs/outbound-requests.md). There is no bypass here. Redirects are NOT followed (maxRedirects 0):
 * the guard strips Authorization and Cookie on a cross-origin hop but not x-api-key, and Immich has
 * no reason to redirect its own API.
 *
 * Only IMAGE and VIDEO assets whose type the library accepts are media; anything else (RAW files,
 * audio, "other") is listed as not media, so it is counted and skipped. Trashed, offline, hidden
 * (a live photo's motion part) and locked assets are not listed at all: they leave the playlist like
 * a photo taken out of the album.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const config = require('../config');

const TIMEOUT_MS = 20000;
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;
const DOWNLOAD_IDLE_MS = 60 * 1000;
// An album answer carries every asset with its EXIF block, a few KB each: this holds several thousand.
// A larger album is listed through the paged search API instead (listFolder).
const MAX_JSON_BYTES = 16 * 1024 * 1024;
// Above this many assets an album is listed straight through the paged search API, without
// downloading the full album answer first.
const LARGE_ALBUM = 1000;
const SEARCH_PAGE = 250;
const MAX_PAGES = 100;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Printable ASCII without spaces: what an Immich API key looks like (base64url-ish, ~43 chars).
const KEY_RE = /^[\x21-\x7e]{16,256}$/;

// What lib/upload-sniff.js accepts, so a listed file is one the library can take.
const MEDIA_MIME_RE = /^(image\/(jpeg|png|gif|webp|bmp|avif|heic|heif)|video\/(mp4|webm|quicktime))$/i;
const MEDIA_EXT_RE = /\.(jpe?g|png|gif|webp|bmp|avif|heic|heif|mp4|m4v|webm|mov)$/i;
// HEIC/HEIF photos (every iPhone's default): synced as Immich's converted copy, never as the original.
const HEIC_MIME_RE = /^image\/(heic|heif)(-sequence)?$/i;
const HEIC_EXT_RE = /\.(heic|heif)$/i;
// What Immich serves as a converted copy (image.preview.format / image.fullsize.format: JPEG by
// default, or WebP).
const PREVIEW_MIME_RE = /^image\/(jpeg|webp)$/i;
const PROBE_TIMEOUT_MS = 10000;
const PROBE_PARALLEL = 4;
const extFor = (type) => (/webp/i.test(String(type || '')) ? '.webp' : '.jpg');
const typeOf = (h) => String((h && h['content-type']) || '').split(';')[0].trim();

class ImmichError extends Error {
  constructor(message, { status = 400, code = 'immich_error' } = {}) { super(message); this.status = status; this.code = code; }
}

/* ============================== addresses and keys ============================== */

/**
 * The Immich server's base URL from what a person typed: the server address, an album link
 * (".../albums/<id>") or an address ending in /api. http(s) only, no user:password@, no query.
 * Returns "scheme://host[:port][/prefix]" without a trailing slash.
 */
function normaliseBase(input) {
  let u;
  try { u = new URL(String(input || '').trim()); } catch { throw new ImmichError('Enter your Immich server\'s address, for example https://photos.example.com or http://immich.lan:2283.', { code: 'immich_bad_url' }); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new ImmichError('The Immich address must start with http:// or https://.', { code: 'immich_bad_url' });
  if (u.username || u.password) throw new ImmichError('Leave the user name and password out of the Immich address; the API key is entered separately.', { code: 'immich_bad_url' });
  let p = u.pathname.replace(/\/+$/, '');
  p = p.replace(/\/albums\/[^/]*$/i, '').replace(/\/(albums|photos)$/i, '').replace(/\/api$/i, '');
  if (!/^(\/[A-Za-z0-9._~-]+)*$/.test(p)) throw new ImmichError('That does not look like an Immich server address.', { code: 'immich_bad_url' });
  return `${u.protocol}//${u.host}${p}`;
}

/** { base, albumId } from an album link (what the album page in Immich shows in the address bar). */
function parseAlbumRef(input) {
  let u;
  try { u = new URL(String(input || '').trim()); } catch { throw new ImmichError('Choose an album.', { code: 'immich_bad_album' }); }
  const m = /\/albums\/([^/]+)\/?$/i.exec(u.pathname);
  if (!m || !UUID_RE.test(m[1])) throw new ImmichError('Choose an album (an Immich album link ends in /albums/ and the album\'s id).', { code: 'immich_bad_album' });
  return { base: normaliseBase(input), albumId: m[1].toLowerCase() };
}

/** Canonical album link, stored as the folder's share_url. */
function validateShareUrl(input) {
  const { base, albumId } = parseAlbumRef(input);
  return `${base}/albums/${albumId}`;
}

/** The API key as typed (trimmed), or throws. */
function validateApiKey(input) {
  const k = String(input == null ? '' : input).trim();
  if (!k) throw new ImmichError('Enter an Immich API key (in Immich: Account Settings, API Keys).', { code: 'immich_no_key' });
  if (!KEY_RE.test(k)) throw new ImmichError('That does not look like an Immich API key. Copy the key Immich shows once, when it is created.', { code: 'immich_bad_key' });
  return k;
}

/** The decrypted key of a synced album, or throws. Fails CLOSED when it cannot be decrypted. */
function apiKeyFor(folder) {
  if (!folder || !folder.api_key_enc) throw new ImmichError('This album has no Immich API key stored (an imported or older sync). Enter one with "Change API key".', { status: 409, code: 'immich_no_key' });
  const k = require('./secretbox').decrypt(folder.api_key_enc);
  if (!k) throw new ImmichError('The Immich API key could not be decrypted (the server\'s secret changed). Enter it again with "Change API key".', { status: 409, code: 'immich_key_unreadable' });
  return k;
}

/* ============================== HTTP ============================== */

/** A transport failure from lib/ssrf-guard, as something a person can act on. Never echoes the key. */
function transportError(e) {
  const ssrf = require('./ssrf-guard');
  if (e instanceof ImmichError) return e;
  if (e && e.code === 'ssrf') {
    const reason = String(e.reason || '');
    // A name that does not resolve is a typing mistake, not a private address: on a self-hosted
    // server say so (on a shared one the answer stays the same either way, so it says nothing about
    // which internal names exist).
    if (config.selfHosted && (reason === 'dns-fail' || reason === 'no-address')) {
      return new ImmichError('Could not find a server by that name. Check the Immich address (a typing mistake, or a name only your own computer knows; the IP address works too).', { status: 400, code: 'immich_dns' });
    }
    // Cloud metadata is never allowed, so no hint that an administrator could open it.
    const ip = reason.startsWith('blocked-ip:') ? reason.slice('blocked-ip:'.length) : '';
    const hint = config.selfHosted && !(ip && ssrf.isMetadataIp(ip)) ? ` ${ssrf.privateAddressHint()}` : '';
    return new ImmichError(`This server will not connect to that address.${hint}`, { status: 400, code: 'ssrf_refused' });
  }
  if (e && e.code === 'timeout') return new ImmichError('Immich did not answer in time.', { status: 504, code: 'immich_timeout' });
  if (e && e.code === 'too-many-redirects') {
    return new ImmichError('Immich answered with a redirect. Enter the exact address Immich is served at (often https:// instead of http://, or without a path).', { status: 502, code: 'immich_redirect' });
  }
  if (e && e.code === 'size-limit') return new ImmichError('Immich\'s answer was too large.', { status: 502, code: 'immich_too_large' });
  const c = String((e && e.code) || '');
  if (c === 'EPROTO' || c.startsWith('ERR_SSL_')) {
    return new ImmichError('Immich did not answer over https at that address. If you open Immich with http://, enter it with http://.', { status: 502, code: 'immich_tls' });
  }
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS_/.test(c)) {
    return new ImmichError('This server does not trust Immich\'s https certificate (a self-signed one, or one for another name). Use the address the certificate is for, or Immich\'s http:// address on your own network.', { status: 502, code: 'immich_cert' });
  }
  return new ImmichError(`Could not reach Immich (${(e && e.code) || 'connection failed'}).`, { status: 502, code: 'immich_unreachable' });
}

function statusError(status, what) {
  if (status === 401) return new ImmichError('Immich did not accept the API key. Check it, or create a new one in Immich (Account Settings, API Keys).', { status: 400, code: 'immich_auth' });
  if (status === 403) return new ImmichError('The Immich API key is not allowed to do this. Give it the album.read, asset.read and asset.download permissions (or all).', { status: 400, code: 'immich_forbidden' });
  if (status === 404 || status === 400) return new ImmichError(`Immich could not find ${what}. It may be gone, or not visible to the API key's user.`, { status: 404, code: 'immich_not_found' });
  if (status === 429 || status === 503) return new ImmichError('Immich is busy; the next sync will try again.', { status: 502, code: `immich_${status}` });
  return new ImmichError(`Immich answered ${status}.`, { status: 502, code: `immich_${status}` });
}

/** One JSON call to `${base}/api${p}`. */
async function apiJson(base, apiKey, p, { method = 'GET', body = null, what = 'that' } = {}) {
  const { guardedRequest } = require('./ssrf-guard');
  let r;
  try {
    r = await guardedRequest(`${base}/api${p}`, {
      method,
      headers: { 'x-api-key': apiKey, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      maxRedirects: 0, timeoutMs: TIMEOUT_MS, maxBytes: MAX_JSON_BYTES, responseType: 'text', acceptAnyStatus: true,
    });
  } catch (e) { throw transportError(e); }
  if (r.statusCode < 200 || r.statusCode >= 300) throw statusError(r.statusCode, what);
  try { return JSON.parse(r.text); } catch { throw new ImmichError('Immich answered with something that is not JSON. Is that the Immich server\'s address?', { status: 502, code: 'immich_not_json' }); }
}

/* ============================== albums ============================== */

/**
 * The albums the key's user can see, by name: [{ id, name, asset_count, shared }]. Immich answers
 * GET /api/albums with the OWNED albums only; albums shared with the user (the "screens" user of
 * docs/immich.md) come from GET /api/albums?shared=true. Both are asked and merged by id. If the
 * second call fails (an older or stricter server), the owned list is still answered.
 */
async function listAlbums(baseInput, apiKeyInput) {
  const base = normaliseBase(baseInput);
  const apiKey = validateApiKey(apiKeyInput);
  const notList = () => new ImmichError('Immich answered with something that is not an album list. Is that the Immich server\'s address?', { status: 502, code: 'immich_not_albums' });
  let owned;
  try {
    owned = await apiJson(base, apiKey, '/albums', { what: 'the album list' });
  } catch (e) {
    // Immich always has /api/albums: a 404 (or 400) there is some other server, or a path under one.
    if (e instanceof ImmichError && e.code === 'immich_not_found') {
      throw new ImmichError('That address does not answer like Immich (it has no album list). Enter the address you open Immich at, for example http://immich.lan:2283.', { status: 400, code: 'immich_not_immich' });
    }
    throw e;
  }
  if (!Array.isArray(owned)) throw notList();
  let shared = [];
  try {
    const body = await apiJson(base, apiKey, '/albums?shared=true', { what: 'the shared album list' });
    if (Array.isArray(body)) shared = body;
  } catch (e) {
    if (!(e instanceof ImmichError)) throw e;
    // Keep the owned albums: a key that works for /albums but not for ?shared=true is no reason to show none.
  }
  const byId = new Map();
  // Immich's own `shared` flag says whether an album is shared. Which list it came from does not:
  // Immich 3 answers every album the user can see on both. Only an answer without the flag falls
  // back to the list.
  const take = (a, fromSharedList) => {
    if (!a || typeof a.id !== 'string' || !UUID_RE.test(a.id)) return;
    const id = a.id.toLowerCase();
    const shared = typeof a.shared === 'boolean' ? a.shared : fromSharedList;
    const prev = byId.get(id);
    if (prev) { prev.shared = prev.shared || shared; return; }
    byId.set(id, {
      id, name: String(a.albumName || '').slice(0, 200) || 'Album',
      asset_count: Number.isFinite(Number(a.assetCount)) ? Number(a.assetCount) : null, shared,
    });
  };
  for (const a of owned) take(a, false);
  for (const a of shared) take(a, true);
  const albums = [...byId.values()];
  albums.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
  return { base, albums };
}

/**
 * Resolve an album link with the key: { driveId: base, itemId: album id, name, webUrl }. The key is
 * passed in by lib/cloud-folders createFolder (not stored yet at that point).
 */
async function resolveFolder(_orgId, shareUrl, { apiKey } = {}) {
  const { base, albumId } = parseAlbumRef(shareUrl);
  const key = validateApiKey(apiKey);
  const album = await apiJson(base, key, `/albums/${albumId}?withoutAssets=true`, { what: 'that album' });
  if (!album || String(album.id || '').toLowerCase() !== albumId) throw new ImmichError('Immich answered with a different album.', { status: 502, code: 'immich_bad_album' });
  return { driveId: base, itemId: albumId, name: String(album.albumName || '').slice(0, 120) || 'Immich album', webUrl: `${base}/albums/${albumId}` };
}

/* ============================== listing ============================== */

// A file name from Immich, safe as a path segment under the synced album: no separators, no controls.
function cleanName(v, id) {
  // eslint-disable-next-line no-control-regex
  const n = String(v || '').replace(/[/\\\x00-\x1f\x7f]/g, '_').trim().slice(0, 255);
  return n || `${id}`;
}

function toFile(a) {
  if (!a || typeof a.id !== 'string' || !UUID_RE.test(a.id)) return null;
  // Not in the album as far as a screen is concerned: trashed, its file missing, or a hidden part.
  // A locked asset (Immich's locked folder) is private to its owner: never put on a screen.
  if (a.isTrashed || a.isOffline || a.visibility === 'hidden' || a.visibility === 'locked') return null;
  const name = cleanName(a.originalFileName, a.id);
  const mime = String(a.originalMimeType || '');
  const type = String(a.type || '').toUpperCase();
  const media = (type === 'IMAGE' || type === 'VIDEO') && (mime ? MEDIA_MIME_RE.test(mime) : MEDIA_EXT_RE.test(name));
  const size = Number(a.exifInfo && a.exifInfo.fileSizeInByte) || 0;
  // The checksum is the original file's SHA-1: it changes exactly when the bytes do.
  const tag = String(a.checksum || a.fileModifiedAt || a.updatedAt || '');
  // A HEIC/HEIF photo is synced as one of Immich's converted copies: which one, its name and its tag
  // are settled by chooseCopies once the album is listed.
  if (media && type === 'IMAGE' && (mime ? HEIC_MIME_RE.test(mime) : HEIC_EXT_RE.test(name))) {
    return { id: a.id.toLowerCase(), name, stem: name.replace(HEIC_EXT_RE, '') || a.id, size, tag, mime, media, heic: true };
  }
  return { id: a.id.toLowerCase(), name, size, tag, mime, media };
}

/** Every asset of the album through the search API, paged. { assets, complete }. */
async function searchAlbum(base, key, albumId, maxMedia) {
  const assets = [];
  let page = 1;
  let media = 0;
  for (let n = 0; n < MAX_PAGES; n++) {
    const body = await apiJson(base, key, '/search/metadata', { method: 'POST', body: { albumIds: [albumId], page, size: SEARCH_PAGE, withExif: true }, what: 'that album' });
    const items = body && body.assets && Array.isArray(body.assets.items) ? body.assets.items : null;
    if (!items) throw new ImmichError('Immich\'s search answer has no asset list.', { status: 502, code: 'immich_bad_search' });
    for (const a of items) { assets.push(a); const f = toFile(a); if (f && f.media) media++; }
    const next = body.assets.nextPage;
    if (next == null || next === '' || !items.length) return { assets, complete: true };
    if (media >= maxMedia) return { assets, complete: false };
    page = Number(next);
    if (!Number.isInteger(page) || page < 1) return { assets, complete: false };
  }
  return { assets, complete: false };
}

/** HEAD one converted copy: { status, type, length }, or { redirect: true }. Throws on a transport error. */
async function headCopy(base, key, id, size) {
  const { guardedRequest } = require('./ssrf-guard');
  try {
    const r = await guardedRequest(`${base}/api/assets/${id}/thumbnail?size=${size}`, {
      method: 'HEAD', headers: { 'x-api-key': key, Accept: 'image/jpeg, image/webp' },
      maxRedirects: 0, timeoutMs: PROBE_TIMEOUT_MS, maxBytes: 64 * 1024, responseType: 'text', acceptAnyStatus: true,
    });
    return { status: r.statusCode, type: typeOf(r.headers), length: Number(r.headers && r.headers['content-length']) || 0 };
  } catch (e) {
    if (e && e.code === 'too-many-redirects') return { redirect: true };
    throw e;
  }
}

/*
 * Which copy each HEIC/HEIF photo syncs as: the full-size one when Immich has it (a 200 with a JPEG
 * or WebP type), else the preview (Immich redirects size=fullsize to size=preview when the setting
 * is off or the photo was made before it was turned on; a redirect is never followed). The tag says
 * which (`<checksum>:fullsize` / `:preview`), so turning the setting on (and regenerating) replaces
 * a preview with the full-size copy once, and nothing is downloaded again while the answer stays
 * the same. The name takes the copy's real extension. `size` is the copy's own (the HEAD's
 * Content-Length, or 0 when unknown: the download's byte cap still applies), not the original's.
 * A photo whose probe fails is `pending`: not copied this time, and not removed either. After one
 * failed probe (Immich down or overloaded) the rest are pending without being asked, so a large
 * album never waits PROBE_TIMEOUT_MS per photo.
 */
async function chooseCopies(base, key, files) {
  const todo = files.filter((f) => f.heic);
  let previewExt = null;   // one preview HEAD per listing: the format is a server-wide setting
  const previewExtension = async (id) => {
    if (previewExt) return previewExt;
    try { const h = await headCopy(base, key, id, 'preview'); previewExt = h.status === 200 ? extFor(h.type) : '.jpg'; } catch { previewExt = '.jpg'; }
    return previewExt;
  };
  let next = 0;
  let broken = false;
  const worker = async () => {
    while (next < todo.length) {
      const f = todo[next++];
      const checksum = f.tag;
      let h = null;
      if (!broken) {
        try { h = await headCopy(base, key, f.id, 'fullsize'); } catch { broken = true; }
      }
      if (h && h.status === 200 && PREVIEW_MIME_RE.test(h.type)) {
        Object.assign(f, { convert: 'fullsize', name: `${f.stem}${extFor(h.type)}`, tag: `${checksum}:fullsize`, size: h.length });
      } else if (h && (h.redirect || h.status === 404 || h.status === 403)) {
        // 403: a key without asset.view; the download says so.
        Object.assign(f, { convert: 'preview', name: `${f.stem}${await previewExtension(f.id)}`, tag: `${checksum}:preview`, size: 0 });
      } else {
        Object.assign(f, { convert: 'preview', name: `${f.stem}.jpg`, tag: `${checksum}:preview`, size: 0, pending: true });
      }
      delete f.stem; delete f.heic;
    }
  };
  await Promise.all(Array.from({ length: Math.min(PROBE_PARALLEL, todo.length) }, worker));
}

/**
 * The album's assets as files: { files, folders: [], complete, incompleteReason? }. Same contract as
 * the other providers' listFolder; an album has no subfolders. `folder` (the cloud_folders row)
 * carries the key.
 *
 * The album is asked for WITHOUT its assets first (a few hundred bytes). An album of more than
 * LARGE_ALBUM assets is listed straight through the paged search API; a smaller one is fetched with
 * its assets, and listed through the search only if that answer has none or fewer than assetCount.
 *
 * ⚠️ COMPLETE ONLY WHEN EVERY ASSET WAS SEEN. A search that finds fewer assets than the album counts
 * (Immich's metadata search leaves out archived or locked assets, depending on its version) or that
 * cannot be done is marked incomplete, so a sync adds and updates but removes nothing, and
 * `incompleteReason` tells the folder's summary why removals are paused.
 */
async function listFolder(_orgId, driveId, itemId, { maxMedia = 1000, folder = null } = {}) {
  if (!UUID_RE.test(String(itemId))) throw new ImmichError('The stored album id is not valid.', { status: 500 });
  const base = normaliseBase(driveId);
  const key = apiKeyFor(folder);
  const what = 'the album';
  const sameAlbum = (a) => a && String(a.id || '').toLowerCase() === String(itemId).toLowerCase();
  const nothingRemoved = (e) => { if (e instanceof ImmichError && !/Nothing was removed/.test(e.message)) e.message += ' Nothing was removed.'; return e; };
  let album;
  try {
    album = await apiJson(base, key, `/albums/${itemId}?withoutAssets=true`, { what });
    if (sameAlbum(album) && !(Number(album.assetCount) > LARGE_ALBUM)) {
      try {
        const full = await apiJson(base, key, `/albums/${itemId}`, { what });
        if (sameAlbum(full)) album = full;
      } catch (e) {
        // Too large to read in one answer: the search API pages through it below.
        if (!(e instanceof ImmichError) || e.code !== 'immich_too_large') throw e;
      }
    }
  } catch (e) { throw nothingRemoved(e); }
  if (!sameAlbum(album)) throw new ImmichError('Immich answered with a different album. Nothing was removed.', { status: 502, code: 'immich_bad_album' });
  const count = Number(album.assetCount);
  let assets = Array.isArray(album.assets) ? album.assets : null;
  let complete = true;
  let incompleteReason = null;
  if (!assets || (Number.isFinite(count) && assets.length < count)) {
    try {
      const s = await searchAlbum(base, key, String(itemId), maxMedia);
      assets = s.assets;
      const found = new Set(assets.map((a) => a && a.id)).size;
      // The search may leave out assets the album holds (archived ones, depending on the Immich
      // version): unless it found as many as the album counts, it removes nothing.
      complete = s.complete && (!Number.isFinite(count) || found >= count);
      if (s.complete && !complete) {
        incompleteReason = `Immich's search listed ${found} of the album's ${count} items (archived or locked items are not listed by it), so removals are paused: nothing is removed from this album until every item is listed.`;
      }
    } catch (e) {
      if (e instanceof ImmichError && (e.code === 'immich_auth' || e.code === 'immich_forbidden')) throw e;
      if (!assets) throw new ImmichError(`Immich did not list the album's photos (${e && e.message}). Nothing was removed.`, { status: 502, code: 'immich_no_assets' });
      complete = false;   // a short album answer and no search: add what is there, remove nothing
      incompleteReason = `Immich listed only ${assets.length} of the album's ${count} items, so removals are paused: nothing is removed from this album until every item is listed.`;
    }
  }
  const files = [];
  const seen = new Set();
  let media = 0;
  for (const a of assets) {
    const f = toFile(a);
    if (!f || seen.has(f.id)) continue;
    seen.add(f.id);
    if (f.media && media >= maxMedia) { complete = false; break; }
    files.push(f);
    if (f.media) media++;
  }
  await chooseCopies(base, key, files);
  return { files, folders: [], complete, ...(incompleteReason && !complete ? { incompleteReason } : {}) };
}

/* ============================== download ============================== */

/**
 * Download one asset to `destDir`, refusing anything over `maxBytes`. Returns { path, size }. The
 * original, or for a HEIC/HEIF photo (`file.convert`, from chooseCopies) Immich's full-size or
 * preview JPEG/WebP copy.
 */
async function downloadFile(_orgId, driveId, itemId, { destDir, maxBytes, folder = null, file = null } = {}) {
  if (!UUID_RE.test(String(itemId))) throw new ImmichError('Not an Immich asset id.', { status: 400 });
  const base = normaliseBase(driveId);
  const key = apiKeyFor(folder);
  const convert = file && (file.convert === 'fullsize' || file.convert === 'preview') ? file.convert : null;
  const preview = !!convert;
  const { guardedRequest } = require('./ssrf-guard');
  let r;
  try {
    r = await guardedRequest(`${base}/api/assets/${String(itemId).toLowerCase()}/${convert ? `thumbnail?size=${convert}` : 'original'}`, {
      headers: { 'x-api-key': key, Accept: preview ? 'image/jpeg, image/webp' : 'application/octet-stream' },
      maxRedirects: 0, timeoutMs: TIMEOUT_MS, idleTimeoutMs: DOWNLOAD_IDLE_MS, responseType: 'stream', acceptAnyStatus: true,
    });
  } catch (e) {
    // The full-size copy went away since the listing (the setting turned off): never follow Immich's
    // redirect; the next listing picks the preview.
    if (convert === 'fullsize' && e && e.code === 'too-many-redirects') {
      throw new ImmichError('Immich no longer has a full-size copy of this HEIC photo. The next sync takes its preview.', { status: 409, code: 'immich_no_fullsize' });
    }
    throw transportError(e);
  }
  const res = r.res;
  if (r.statusCode !== 200) {
    res.resume();
    if (preview && r.statusCode === 403) {
      throw new ImmichError('A HEIC photo: screens cannot show HEIC, so Immich\'s JPEG copy is synced, and this API key may not read it. Give the key the asset.view permission too (or all).', { status: 400, code: 'immich_forbidden' });
    }
    if (preview && r.statusCode === 404) {
      throw new ImmichError('A HEIC photo whose JPEG copy Immich has not made yet. The next sync tries again.', { status: 404, code: 'immich_no_preview' });
    }
    throw statusError(r.statusCode, 'that photo');
  }
  if (preview && !PREVIEW_MIME_RE.test(typeOf(res.headers))) {
    res.destroy();
    throw new ImmichError('Immich\'s copy of this HEIC photo is not a JPEG or WebP image.', { status: 502, code: 'immich_bad_preview' });
  }
  const declared = Number(res.headers['content-length']);
  if (maxBytes && declared > maxBytes) { res.destroy(); throw new ImmichError('The file is larger than this server accepts.', { status: 413, code: 'too_large' }); }
  const dest = path.join(destDir, `${crypto.randomUUID()}.part`);
  const out = fs.createWriteStream(dest);
  let total = 0;
  // The guard's deadline covers the headers; the body gets its own (and the idle timer above).
  const deadline = setTimeout(() => res.destroy(new ImmichError('Immich did not finish sending the file in time.', { status: 504, code: 'immich_timeout' })), DOWNLOAD_TIMEOUT_MS);
  if (deadline.unref) deadline.unref();
  try {
    await pipeline(res, async function* (src) {
      for await (const chunk of src) {
        total += chunk.length;
        if (maxBytes && total > maxBytes) throw new ImmichError('The file is larger than this server accepts.', { status: 413, code: 'too_large' });
        yield chunk;
      }
    }, out);
  } catch (e) {
    if (!out.closed) await new Promise((done) => { out.once('close', done); out.destroy(); });
    await fs.promises.unlink(dest).catch(() => { /* */ });
    if (e instanceof ImmichError) throw e;
    if (e && e.syscall && e.path === dest) throw new ImmichError(`Could not save the downloaded file on this server (${e.code || e.message}).`, { status: 500, code: 'write_failed' });
    throw transportError(e);
  } finally { clearTimeout(deadline); }
  return { path: dest, size: total };
}

module.exports = {
  ImmichError, normaliseBase, parseAlbumRef, validateShareUrl, validateApiKey, apiKeyFor,
  listAlbums, resolveFolder, listFolder, downloadFile,
  NEEDS_API_KEY: true, UUID_RE,
};
