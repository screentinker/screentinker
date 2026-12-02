'use strict';

/*
 * #940: image URLs from a data source, shown as slide images and kept offline like library media.
 *
 * A slide photo, lettering artwork or background can be bound to a data source field instead of a
 * library item: `content_ds: "{{ds:events.row1_photo}}"` on the element, `background_ds` on the
 * slide. The field's value is an image URL (a headless CMS asset, a shop's product photo). The
 * SERVER downloads it and keeps it as an ordinary library item, so:
 *
 *   - the slide references a local content id, it goes into widget_media, and every player caches
 *     it for offline play exactly like an uploaded photo (lib/slide-media.js);
 *   - the remote URL never reaches a player or the slide page.
 *
 * The binding is stored as the same `{{ds:slug.field}}` tag text uses ON PURPOSE: renaming a source
 * rewrites it (slug-refs.js), and a sync that changes the field bumps the slides showing it
 * (service.js showsChange / bumpDependentWidgets) with no second mechanism to keep in step.
 *
 * ⚠️ THE URL COMES FROM THIRD-PARTY DATA, SO EVERY FETCH IS AN SSRF SURFACE. Each one goes through
 * lib/ssrf-guard guardedRequest: http/https only, no userinfo, every resolved address vetted (cloud
 * metadata always refused, private ranges refused unless the operator opened them with
 * OUTBOUND_ALLOW_HOSTS / OUTBOUND_ALLOW_PRIVATE), the socket pinned to the vetted address (no DNS
 * rebinding), every redirect re-vetted, a deadline, an idle timeout and a byte cap. No credential
 * of the data source is sent: the request carries no Authorization or Cookie at all.
 *
 * ⚠️ THE BYTES ARE NOT TRUSTED EITHER. Content-Type is ignored; the magic bytes must say JPEG, PNG,
 * GIF or WebP (lib/upload-sniff), and the header must declare a canvas this server and a player can
 * decode (lib/image-dims; no decompression bombs). Only then does the file go through the normal
 * ingest (lib/content-ingest) or replace (lib/content-replace) path.
 *
 * Tables (db/database.js):
 *   data_source_images        (source, sha256(url)) -> content_id, validators, status. The fetch
 *                             ledger; written and read on the node that fetches only.
 *   data_source_image_fields  (source, field) -> content_id. What a slide shows; replicated (scale-out)
 *                             so a replica renders the same image the primary fetched.
 *
 * Failure keeps the last good image: a field's row changes only when its new URL produced a good
 * image. A field with no good image yet falls back to the element's own library photo, if the author
 * set one, else nothing (the slide's colour / an empty photo box). Never an error on the wall.
 *
 * Scale-out: only the node that syncs the source fetches (the poller and the refresh route already
 * run on the primary for a copied workspace, service.js LOCAL_ROWS_SQL); a copied workspace is also
 * refused here, belt and braces. Content rows and the field rows replicate.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const dbOf = () => require('../../db/database').db;

/* ============================== limits ============================== */

const LIMITS = {
  maxBytes: 10 * 1024 * 1024,        // one image
  maxPixels: 40 * 1000 * 1000,       // declared canvas (decompression-bomb guard)
  maxSide: 16384,
  timeoutMs: 20000,                  // whole request
  idleTimeoutMs: 10000,              // socket silent this long: give up
  maxRedirects: 3,
  urlsPerSync: 50,                   // distinct URLs one source may have fetched in one sync
  fieldsPerSource: 200,              // bound fields considered per source
  syncBudgetMs: 120000,              // wall time one source's image pass may take
  perSourcePerHour: 300,             // fetch attempts per source per hour
  globalPerMinute: 120,              // fetch attempts per process per minute, shared fairly (takeBudget)
  perTenantPerMinute: 30,            // never more than this for one organization, even when alone
  reservePerMinute: 40,              // of globalPerMinute, kept for organizations below reserveFloor
  reserveFloor: 2,                   // ... so a newly active organization gets this many at once
  concurrency: 3,                    // fetches in flight per process
  perTenantConcurrency: 1,           // ... and per organization, so slow hosts of one tenant hold one slot
  recheckSec: 3600,                  // an unchanged URL is re-checked (conditionally) at most hourly
  retryBaseSec: 60,                  // a failed URL waits 60s, 120s, 240s ... up to retryMaxSec
  retryMaxSec: 6 * 3600,
  graceSec: 24 * 3600,               // an image no field uses any more is removed after this
};

// The image formats every player decodes. SVG is deliberately not here (a document, not a bitmap),
// nor AVIF/HEIC (not decodable on older signage WebViews).
const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

/* ============================== bindings ============================== */

// Exactly one tag and nothing else, the renderer's slug/key pattern (slide-render.js).
const BINDING_RE = /^\{\{ds:([a-zA-Z0-9_-]{1,64})\.([a-zA-Z0-9_]{1,100})\}\}$/;
const MAX_BINDING = 180;

/** A stored binding as `{ slug, field }`, or null when it is not exactly one valid tag. */
function parseBinding(v) {
  if (typeof v !== 'string' || v.length > MAX_BINDING) return null;
  const m = BINDING_RE.exec(v);
  return m ? { slug: m[1], field: m[2] } : null;
}

/** The binding normalised for storage (the tag), or null. */
function normalizeBinding(v) {
  const b = parseBinding(v);
  return b ? `{{ds:${b.slug}.${b.field}}}` : null;
}

const CONTENT_DS_LIKE = '%"content_ds":"{{ds:%';
const BACKGROUND_DS_LIKE = '%"background_ds":"{{ds:%';
const BOUND_WIDGETS_SQL = 'SELECT config, draft_config FROM widgets WHERE workspace_id = ? AND (config LIKE ? OR config LIKE ? OR draft_config LIKE ? OR draft_config LIKE ?)';
const BOUND_DECKS_SQL = 'SELECT doc FROM slide_decks WHERE workspace_id = ? AND (doc LIKE ? OR doc LIKE ?)';
const hasBindings = (text) => typeof text === 'string' && (text.includes('"content_ds"') || text.includes('"background_ds"'));

/*
 * The fields of `slug` that some slide shows as an IMAGE, read from the stored text of the
 * workspace's widgets (live and draft) and slide decks (so the editor can preview a binding before
 * it is published). Only these are ever fetched: a URL that no slide binds as an image is data, not
 * something this server downloads.
 */
function boundFields(workspaceId, slug) {
  const out = new Set();
  if (!workspaceId || !slug) return out;
  const re = /"(?:content_ds|background_ds)":"\{\{ds:([a-zA-Z0-9_-]{1,64})\.([a-zA-Z0-9_]{1,100})\}\}"/g;
  const want = String(slug).toLowerCase();
  const scan = (text) => {
    if (!hasBindings(text)) return;
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) && out.size < LIMITS.fieldsPerSource) if (m[1].toLowerCase() === want) out.add(m[2]);
  };
  const db = dbOf();
  // The LIKE runs in SQLite, so a workspace with no binding anywhere costs one scan and no parsing.
  for (const w of db.prepare(BOUND_WIDGETS_SQL).all(workspaceId, CONTENT_DS_LIKE, BACKGROUND_DS_LIKE, CONTENT_DS_LIKE, BACKGROUND_DS_LIKE)) { scan(w.config); scan(w.draft_config); }
  try { for (const d of db.prepare(BOUND_DECKS_SQL).all(workspaceId, CONTENT_DS_LIKE, BACKGROUND_DS_LIKE)) scan(d.doc); } catch (_) { /* table absent in a stripped test db */ }
  return out;
}

/** Would an image pass for this source do anything? (a bound field, or field rows to clear) */
function hasImageWork(row) {
  if (!row || !row.id || !row.workspace_id) return false;
  const db = dbOf();
  if (copiedWorkspace(db, row.workspace_id)) return false;
  if (boundFields(row.workspace_id, row.slug).size) return true;
  try { return !!db.prepare('SELECT 1 FROM data_source_image_fields WHERE data_source_id = ?').get(row.id); } catch (_) { return false; }
}

/* ============================== render side ============================== */

/**
 * A slide config with its bindings resolved to the managed content ids, for the renderer and the
 * widget_media list. Returns the SAME object when the slide has no binding, so a slide without one
 * renders byte for byte as before. The workspace scope is the renderer's (imageResolverFor): only a
 * source of this workspace is consulted, and the id it yields is still checked against the
 * workspace by whoever turns it into a URL.
 *
 * A binding with no good image yet keeps the element's own content_id (the author's fallback photo).
 */
function applyToSlideConfig(cfg, workspaceId, db = dbOf()) {
  if (!cfg || typeof cfg !== 'object' || !workspaceId) return cfg;
  const tpl = cfg.template;
  if (!tpl || typeof tpl !== 'object') return cfg;
  const els = Array.isArray(tpl.elements) ? tpl.elements : [];
  const bound = els.some((e) => e && typeof e === 'object' && parseBinding(e.content_ds)) || !!parseBinding(tpl.background_ds);
  if (!bound) return cfg;
  const memo = new Map();
  const resolve = (tag) => {
    const b = parseBinding(tag);
    if (!b) return null;
    const k = `${b.slug.toLowerCase()}.${b.field}`;
    if (!memo.has(k)) {
      let id = null;
      try {
        const r = db.prepare(`SELECT f.content_id FROM data_source_image_fields f JOIN data_sources s ON s.id = f.data_source_id
                               WHERE s.workspace_id = ? AND lower(s.slug) = lower(?) AND f.field = ? AND f.workspace_id = ?`).get(workspaceId, b.slug, b.field, workspaceId);
        id = r && r.content_id ? r.content_id : null;
      } catch (_) { id = null; }
      memo.set(k, id);
    }
    return memo.get(k);
  };
  const template = { ...tpl };
  if (parseBinding(tpl.background_ds)) {
    const id = resolve(tpl.background_ds);
    if (id) template.background_content_id = id;
  }
  template.elements = els.map((e) => {
    if (!e || typeof e !== 'object' || !parseBinding(e.content_ds)) return e;
    const id = resolve(e.content_ds);
    return id ? { ...e, content_id: id } : e;
  });
  return { ...cfg, template };
}

/** field -> { content_id, url } for the dashboard (editor preview), one source. */
function fieldImages(sourceId, workspaceId) {
  const out = {};
  try {
    const rows = dbOf().prepare(`SELECT f.field, f.content_id, c.filepath FROM data_source_image_fields f
                                  JOIN content c ON c.id = f.content_id AND c.workspace_id = ?
                                 WHERE f.data_source_id = ? AND f.workspace_id = ?`).all(workspaceId, sourceId, workspaceId);
    for (const r of rows) out[r.field] = { content_id: r.content_id, url: r.filepath ? `/uploads/content/${encodeURIComponent(r.filepath)}` : null };
  } catch (_) { /* table absent: nothing */ }
  return out;
}

/* ============================== limits at runtime ============================== */

/*
 * ⚠️ FAIR SHARE PER ORGANIZATION, NOT FIRST COME FIRST SERVED, AND NOT PER WORKSPACE. The fetch
 * slots and the per-minute budget are process-wide, and a process serves many tenants. With a plain
 * shared pool a few sources returning fresh (or instantly refused) URLs every sync used the whole
 * minute budget, and a few slow-dripping hosts held every slot. Keyed by workspace it was still
 * unfair: one account may make 25 workspaces. So the TENANT is the organization (the workspace
 * itself for one without):
 *
 *   - slots: at most perTenantConcurrency in flight per tenant, `concurrency` in all; a freed slot
 *     goes to the next TENANT in round-robin order, not the next caller;
 *   - budget: a hard ceiling of globalPerMinute attempts a minute in all. Of it, reservePerMinute is
 *     kept back: tenants share the rest (each at most (ceiling - reserve) / active tenants, never
 *     above perTenantPerMinute), and the reserve serves only tenants that have made fewer than
 *     reserveFloor attempts this minute, so an organization arriving when the others have used
 *     the pool still gets its first attempts at once (guaranteed while fewer than
 *     reservePerMinute / reserveFloor other organizations are also new this minute; past that the
 *     hard ceiling wins and it waits for the minute to roll). Every attempt counts, refused and
 *     failed ones included, against the tenant that made it and no other;
 *   - a caller waits for a slot only until its own deadline, then gives up (the picture is fetched on
 *     a later pass; the data itself was stored before the image pass began, see service.js).
 */
const tenantCache = new Map();
function tenantOf(workspaceId) {
  if (!workspaceId) return 'none';
  if (tenantCache.has(workspaceId)) return tenantCache.get(workspaceId);
  let t = `ws:${workspaceId}`;
  try {
    const r = dbOf().prepare('SELECT organization_id FROM workspaces WHERE id = ?').get(workspaceId);
    if (r && r.organization_id) t = `org:${r.organization_id}`;
  } catch (_) { /* keep the workspace */ }
  if (tenantCache.size > 10000) tenantCache.clear();
  tenantCache.set(workspaceId, t);
  return t;
}

let active = 0;
const activeBy = new Map();     // tenant -> fetches in flight
const waitQueues = new Map();   // tenant -> [{ resolve, timer }]
let rrOrder = [];               // tenants with waiters, round-robin

class SlotTimeout extends Error {}

function grantNext() {
  let granted = true;
  while (granted && active < LIMITS.concurrency) {
    granted = false;
    for (let i = 0; i < rrOrder.length; i++) {
      const ws = rrOrder[i];
      const q = waitQueues.get(ws);
      if (!q || !q.length) { rrOrder.splice(i, 1); waitQueues.delete(ws); i--; continue; }
      if ((activeBy.get(ws) || 0) >= LIMITS.perTenantConcurrency) continue;
      const w = q.shift();
      clearTimeout(w.timer);
      active += 1;
      activeBy.set(ws, (activeBy.get(ws) || 0) + 1);
      // To the back of the line: the next free slot goes to another tenant first.
      rrOrder.splice(i, 1);
      if (q.length) rrOrder.push(ws); else waitQueues.delete(ws);
      w.resolve();
      granted = true;
      break;
    }
  }
}

/** Run fn in a fetch slot for tenant `ws`, waiting at most until `deadline` (epoch ms). Throws SlotTimeout. */
async function withSlot(ws, deadline, fn) {
  const mine = activeBy.get(ws) || 0;
  if (active < LIMITS.concurrency && mine < LIMITS.perTenantConcurrency && !(waitQueues.get(ws) || []).length) {
    active += 1;
    activeBy.set(ws, mine + 1);
  } else {
    const wait = deadline - Date.now();
    if (wait <= 0) throw new SlotTimeout();
    await new Promise((resolve, reject) => {
      const entry = { resolve, timer: null };
      entry.timer = setTimeout(() => {
        const q = waitQueues.get(ws) || [];
        const at = q.indexOf(entry);
        if (at >= 0) q.splice(at, 1);
        if (!q.length) { waitQueues.delete(ws); rrOrder = rrOrder.filter((x) => x !== ws); }
        reject(new SlotTimeout());
      }, wait);
      entry.timer.unref?.();
      if (!waitQueues.has(ws)) { waitQueues.set(ws, []); rrOrder.push(ws); }
      waitQueues.get(ws).push(entry);
    });
  }
  try { return await fn(); } finally {
    active -= 1;
    const n = (activeBy.get(ws) || 1) - 1;
    if (n > 0) activeBy.set(ws, n); else activeBy.delete(ws);
    grantNext();
  }
}

const sourceWindow = new Map();      // source id -> [epoch ms of each attempt in the last hour]
const tenantWindow = new Map();   // tenant -> [epoch ms of each attempt in the last minute]
/** May tenant `tenant` make one more attempt for `sourceId` now? Counts the attempt when it may. */
function takeBudget(sourceId, tenant = 'none', now = Date.now()) {
  let total = 0;
  let busyTenants = 0;
  for (const [t, ts] of tenantWindow) {
    const live = ts.filter((x) => now - x < 60000);
    if (live.length) { tenantWindow.set(t, live); total += live.length; busyTenants++; } else tenantWindow.delete(t);
  }
  const mine = tenantWindow.get(tenant) || [];
  const tenants = busyTenants + (mine.length ? 0 : 1);
  const pool = LIMITS.globalPerMinute - LIMITS.reservePerMinute;
  const share = Math.min(LIMITS.perTenantPerMinute, Math.max(1, Math.floor(pool / tenants)));
  const src = (sourceWindow.get(sourceId) || []).filter((t) => now - t < 3600000);
  // An empty window is forgotten, so a source that stopped fetching leaves nothing behind.
  if (src.length) sourceWindow.set(sourceId, src); else sourceWindow.delete(sourceId);
  if (src.length >= LIMITS.perSourcePerHour || mine.length >= share || total >= LIMITS.globalPerMinute) return false;
  // The shared pool is spent: only a tenant still under the floor may use the reserve.
  if (total >= pool && mine.length >= Math.min(LIMITS.reserveFloor, share)) return false;
  sourceWindow.set(sourceId, src);
  mine.push(now);
  tenantWindow.set(tenant, mine);
  src.push(now);
  return true;
}

/** Attempts counted in the last minute, all tenants (tests, diagnostics). */
function budgetUsed(now = Date.now()) {
  let n = 0;
  for (const ts of tenantWindow.values()) n += ts.filter((x) => now - x < 60000).length;
  return n;
}

/* ============================== fetch + validate ============================== */

class ImageError extends Error {
  constructor(message, code) { super(message); this.name = 'ImageError'; this.code = code || 'image'; this.userMessage = message; }
}

/** Is this value an image URL we may try? (shape only; the guard does the rest) */
function checkUrl(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s || s.length > 2000) return null;
  let u;
  try { u = new URL(s); } catch (_) { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  return u.toString();
}

const urlHash = (url) => crypto.createHash('sha256').update(url).digest('hex');

/** An operator-safe reason, never an internal address or port. */
function describe(err) {
  if (err && err.userMessage) return String(err.userMessage).slice(0, 200);
  try { return require('./service').describeSyncError(err); } catch (_) { return 'The image could not be fetched'; }
}

/*
 * One guarded GET. Resolves { notModified } or { buffer, etag, lastModified }. Throws on anything
 * that is not a usable image.
 */
async function fetchImage(url, { validators = null, maxBytes }) {
  const { guardedRequest } = require('../ssrf-guard');
  let res;
  try {
    res = await guardedRequest(url, {
      method: 'GET',
      // No Authorization, no Cookie: a data source's credentials are for its API, never for the
      // hosts its data points at.
      headers: { 'User-Agent': 'ScreenTinker-DataSourceImage/1', Accept: 'image/jpeg,image/png,image/webp,image/gif;q=0.9,*/*;q=0.1' },
      timeoutMs: LIMITS.timeoutMs,
      idleTimeoutMs: LIMITS.idleTimeoutMs,
      maxRedirects: LIMITS.maxRedirects,
      maxBytes,
      responseType: 'buffer',
      validators,
    });
  } catch (err) {
    if (err && err.code === 'size-limit') throw new ImageError(`The image is larger than ${Math.max(1, Math.round(maxBytes / 1048576))} MB`, 'size-limit');
    throw err;
  }
  if (res.notModified) return { notModified: true };
  return { buffer: res.buffer, etag: headerOf(res.headers, 'etag'), lastModified: headerOf(res.headers, 'last-modified') };
}
function headerOf(h, k) {
  const v = h && h[k];
  return typeof v === 'string' && v.length <= 200 ? v : null;
}

/** The bytes must BE an image we accept, whatever the server called them. Returns the mime. */
function validateImage(buf) {
  const { sniffMime } = require('../upload-sniff');
  const mime = buf && buf.length ? sniffMime(buf.subarray(0, 4096)) : null;
  if (!mime || !IMAGE_MIMES.has(mime)) throw new ImageError('The address did not return a JPEG, PNG, GIF or WebP image', 'not-image');
  const dims = require('../image-dims').headerDims(buf, mime);
  if (!dims || !(dims.width > 0) || !(dims.height > 0)) throw new ImageError('The image could not be read', 'not-image');
  if (dims.width > LIMITS.maxSide || dims.height > LIMITS.maxSide || dims.width * dims.height > LIMITS.maxPixels) {
    throw new ImageError(`The image is too large (${dims.width}x${dims.height} pixels)`, 'too-large');
  }
  return mime;
}

/* ============================== library items ============================== */

// Whose storage allowance the bytes count against: the workspace's organization owner, which is the
// subject the plan limits are read through (middleware/subscription limitSubject).
function ownerOf(workspaceId) {
  try {
    const r = dbOf().prepare('SELECT o.owner_user_id AS u FROM workspaces w JOIN organizations o ON o.id = w.organization_id WHERE w.id = ?').get(workspaceId);
    if (r && r.u && dbOf().prepare('SELECT 1 FROM users WHERE id = ?').get(r.u)) return r.u;
  } catch (_) { /* */ }
  return null;
}

/** { cap, limited }: the most one download may write now; limited = the plan has a storage limit. */
function maxBytesFor(userId, workspaceId, inFlight = 0) {
  const config = require('../../config');
  let room = null;
  try { room = require('../../middleware/subscription').storageRoomBytes(userId, workspaceId); } catch (_) { room = null; }
  let cap = Math.min(LIMITS.maxBytes, config.maxFileSize || LIMITS.maxBytes);
  if (room != null) cap = Math.min(cap, room - inFlight);
  return { cap, limited: room != null };
}

function displayName(slug, url) {
  let base = 'image';
  try { base = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() || 'image'); } catch (_) { /* */ }
  base = base.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+/, '').slice(0, 60) || 'image';
  return `${slug}-${base}`.slice(0, 100);
}

// Written under contentDir as `<uuid>.part`, the shape ingest/replace take (lib/upload-sniff).
// Asynchronous: contentDir can be a network share on-prem, and up to 10 MB written synchronously
// there would stall every request this process serves.
async function stage(buf) {
  const config = require('../../config');
  const p = path.join(config.contentDir, `${crypto.randomUUID()}.part`);
  await fs.promises.mkdir(config.contentDir, { recursive: true });
  try { await fs.promises.writeFile(p, buf, { mode: 0o644 }); } catch (e) {
    fs.promises.unlink(p).catch(() => { /* never created */ });
    throw e;
  }
  return p;
}

/*
 * The columns a content draft takes from the BYTES (content-replace.js approval branch). A managed
 * item can carry such a draft that THIS MODULE made, before replacements skipped approval:
 * publishing it later would put an OLD feed picture back, and while it sits there the URL's
 * validators describe bytes no screen shows. See fetchOneWithin.
 *
 * ⚠️ ONLY THE SYSTEM'S OWN DRAFT. A person may Replace a managed item by hand (PUT
 * /api/content/:id/replace) while approval is on; that draft is waiting in the approval queue and
 * must survive every pass, with the validators left alone. Told apart by history: a system replace
 * never recorded a revision (keepHistory: false) and ingest records none, while every person's
 * replace, restore or edit records one under their actor. Any revision other than the system's or
 * the boot-time baseline snapshot means the draft may be a person's, so it is kept (the safe side). No table: kept too.
 */
const BYTE_DRAFT_KEYS = ['filepath', 'mime_type', 'file_size', 'thumbnail_path', 'width', 'height', 'duration_sec', 'byte_digest', 'bundle_entry'];
function systemByteDraftOf(db, live) {
  if (!live || !live.draft_json) return null;
  let d = null;
  try { d = JSON.parse(live.draft_json); } catch (_) { return null; }
  if (!d || typeof d !== 'object' || !d.filepath) return null;
  try {
    if (db.prepare("SELECT 1 FROM revisions WHERE resource_type = 'content' AND resource_id = ? AND COALESCE(actor_kind, 'user') NOT IN ('system', 'baseline') LIMIT 1").get(live.id)) return null;
  } catch (_) { return null; }
  return d;
}
/** Drop the bytes part of a managed item's SYSTEM draft (its files too); any other pending edit stays. */
function dropByteDraft(db, contentId) {
  const live = db.prepare('SELECT * FROM content WHERE id = ?').get(contentId);
  const d = systemByteDraftOf(db, live);
  if (!d) return;
  try { require('../revisions').disposeDraftFiles(db, contentId, d, live); } catch (_) { /* the orphan sweep is the fallback */ }
  const rest = { ...d };
  for (const k of BYTE_DRAFT_KEYS) delete rest[k];
  db.prepare('UPDATE content SET draft_json = ? WHERE id = ?').run(Object.keys(rest).length ? JSON.stringify(rest) : null, contentId);
}

const ACTOR = { userId: null, kind: 'system', label: 'Data source images' };

/* ============================== the sync ============================== */

const busy = new Set();
// Source id -> the newest data that arrived while a pass for it was running. Run once more when
// that pass ends, so a newer sync's images (a table edited during a deck-save pass, say) do not wait
// for the next poll. Only the newest is kept: one follow-up pass, however many syncs came in.
const again = new Map();
const queued = new Set();   // follow-up passes scheduled but not started yet
let io = null;
function setIo(ref) { io = ref || null; }

function sourceGone(db, sourceId) {
  return !db.prepare('SELECT 1 FROM data_sources WHERE id = ?').get(sourceId);
}
function copiedWorkspace(db, workspaceId) {
  try { return !!db.prepare('SELECT 1 FROM workspaces WHERE id = ? AND origin_node_id IS NOT NULL').get(workspaceId); } catch (_) { return false; }
}

/**
 * Fetch the images this source's data points at, for the fields slides bind as images, and point
 * each field at its managed library item. `data` is the source's data as it is about to be stored.
 *
 * Never throws. Returns { changedFields: [...], summary } or null when there is nothing to do (no
 * bound field, a copied workspace, or a pass already running for this source).
 */
async function syncImages(row, data, { now = Date.now() } = {}) {
  if (!row || !row.id || !row.workspace_id || !data || typeof data !== 'object') return null;
  const db = dbOf();
  if (copiedWorkspace(db, row.workspace_id)) return null;
  if (busy.has(row.id)) { again.set(row.id, data); return null; }
  const fields = boundFields(row.workspace_id, row.slug);
  const prevRows = new Map(db.prepare('SELECT * FROM data_source_image_fields WHERE data_source_id = ?').all(row.id).map((r) => [r.field, r]));
  if (!fields.size && !prevRows.size) return null;
  busy.add(row.id);
  const summary = { at: Math.floor(now / 1000), fields: fields.size, images: 0, fetched: 0, unchanged: 0, failed: 0, skipped: 0, errors: [] };
  // The card says a pass is running (it may now run after "Sync now" has answered); the previous
  // pass's counts and warnings stay until this one replaces them.
  markRunning(db, row.id, Math.floor(now / 1000));
  const warn = (msg) => { if (summary.errors.length < 10) summary.errors.push(String(msg).slice(0, 300)); };
  const changed = new Set();
  try {
    // field -> url (null = no image in the data)
    const wanted = new Map();
    for (const f of fields) {
      const v = Object.prototype.hasOwnProperty.call(data, f) ? data[f] : undefined;
      if (v === undefined || v === null || v === '') { wanted.set(f, null); continue; }
      const url = checkUrl(v);
      if (!url) { wanted.set(f, null); warn(`${f}: the value is not an http(s) image address`); continue; }
      wanted.set(f, url);
    }
    const urls = [...new Set([...wanted.values()].filter(Boolean))];
    if (urls.length > LIMITS.urlsPerSync) {
      warn(`${urls.length} image addresses are bound; only the first ${LIMITS.urlsPerSync} are fetched per sync.`);
      summary.skipped += urls.length - LIMITS.urlsPerSync;
    }
    const nowSec = Math.floor(now / 1000);
    const deadline = Date.now() + LIMITS.syncBudgetMs;
    const owner = ownerOf(row.workspace_id);
    const result = new Map();   // url -> content id (good) | null
    const orphans = new Set();  // items a URL moved away from (its bytes now match another item)
    for (const url of urls.slice(0, LIMITS.urlsPerSync)) {
      const hash = urlHash(url);
      let m = db.prepare('SELECT * FROM data_source_images WHERE data_source_id = ? AND url_hash = ?').get(row.id, hash);
      if (!m) {
        db.prepare(`INSERT INTO data_source_images (data_source_id, url_hash, workspace_id, url, status, last_seen_at) VALUES (?, ?, ?, ?, 'pending', ?)`)
          .run(row.id, hash, row.workspace_id, url, nowSec);
        m = db.prepare('SELECT * FROM data_source_images WHERE data_source_id = ? AND url_hash = ?').get(row.id, hash);
      } else {
        db.prepare('UPDATE data_source_images SET last_seen_at = ? WHERE data_source_id = ? AND url_hash = ?').run(nowSec, row.id, hash);
      }
      const live = m.content_id ? db.prepare('SELECT * FROM content WHERE id = ? AND workspace_id = ?').get(m.content_id, row.workspace_id) : null;
      // Fresh enough: no request at all.
      if (live && m.status === 'ok' && m.checked_at && nowSec - m.checked_at < LIMITS.recheckSec) { result.set(url, live.id); summary.unchanged++; continue; }
      // Backing off after failures (keeps whatever it had).
      if (m.status === 'error' && m.checked_at) {
        const wait = Math.min(LIMITS.retryMaxSec, LIMITS.retryBaseSec * 2 ** Math.min(16, Math.max(0, (m.fail_count || 1) - 1)));
        if (nowSec - m.checked_at < wait) { result.set(url, live ? live.id : null); summary.skipped++; continue; }
      }
      if (Date.now() > deadline) { result.set(url, live ? live.id : null); summary.skipped++; continue; }
      if (!takeBudget(row.id, tenantOf(row.workspace_id))) {
        result.set(url, live ? live.id : null);
        summary.skipped++;
        if (!summary.rate_limited) { summary.rate_limited = true; warn('Too many image downloads in a short time; the rest are fetched on a later sync.'); }
        continue;
      }
      try {
        let id;
        try { id = await withSlot(tenantOf(row.workspace_id), deadline, () => fetchOne(db, row, m, live, url, owner)); } catch (e) {
          if (!(e instanceof SlotTimeout)) throw e;
          result.set(url, live ? live.id : null);
          summary.skipped++;
          continue;
        }
        result.set(url, id.contentId);
        if (id.outcome === 'unchanged') summary.unchanged++; else summary.fetched++;
        if (id.outcome === 'replaced') for (const [f, u] of wanted) if (u === url) changed.add(f);
        if (id.orphan) orphans.add(id.orphan);
      } catch (e) {
        const msg = describe(e);
        db.prepare(`UPDATE data_source_images SET status = 'error', last_error = ?, fail_count = fail_count + 1, checked_at = ? WHERE data_source_id = ? AND url_hash = ?`)
          .run(msg, nowSec, row.id, hash);
        result.set(url, live ? live.id : null);
        summary.failed++;
        warn(`${shortUrl(url)}: ${msg}`);
      }
    }

    // Point each field at its image. A field whose URL failed keeps what it had (the last good one).
    db.transaction(() => {
      for (const [f, url] of wanted) {
        const prev = prevRows.get(f);
        if (!url) {
          if (prev && prev.content_id) changed.add(f);
          db.prepare('DELETE FROM data_source_image_fields WHERE data_source_id = ? AND field = ?').run(row.id, f);
          continue;
        }
        const id = result.has(url) ? result.get(url) : null;
        if (!id) continue;   // never good, or skipped: keep the previous row as it is
        if (!prev || prev.content_id !== id) {
          changed.add(f);
          db.prepare(`INSERT INTO data_source_image_fields (data_source_id, field, workspace_id, url_hash, content_id, updated_at) VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(data_source_id, field) DO UPDATE SET url_hash = excluded.url_hash, content_id = excluded.content_id, updated_at = excluded.updated_at`)
            .run(row.id, f, row.workspace_id, urlHash(url), id, nowSec);
        } else if (prev.url_hash !== urlHash(url)) {
          db.prepare('UPDATE data_source_image_fields SET url_hash = ? WHERE data_source_id = ? AND field = ?').run(urlHash(url), row.id, f);
        }
      }
      // Fields no slide binds any more are forgotten; their images age out through the sweep.
      for (const f of prevRows.keys()) {
        if (!fields.has(f)) db.prepare('DELETE FROM data_source_image_fields WHERE data_source_id = ? AND field = ?').run(row.id, f);
      }
    })();
    for (const id of orphans) { try { retire(db, id); } catch (_) { /* the sweep is the fallback */ } }
    summary.images = db.prepare('SELECT COUNT(*) AS n FROM data_source_image_fields WHERE data_source_id = ?').get(row.id).n;
    writeStatus(db, row.id, summary);
    return { changedFields: [...changed], summary };
  } catch (e) {
    console.warn(`[data-source-images] ${row.slug}: ${e && e.message}`);
    writeStatus(db, row.id, summary);   // clears the running mark too
    return { changedFields: [...changed], summary };
  } finally {
    busy.delete(row.id);
    if (again.has(row.id)) {
      const next = again.get(row.id);
      again.delete(row.id);
      // Counted as running from here until the follow-up pass marks itself busy (isRunning).
      queued.add(row.id);
      const t = setTimeout(() => {
        queued.delete(row.id);
        let fresh = null;
        try { fresh = dbOf().prepare('SELECT * FROM data_sources WHERE id = ?').get(row.id); } catch (_) { fresh = null; }
        if (fresh) passAndBump(fresh, next).catch((e) => console.warn(`[data-source-images] ${e && e.message}`));
      }, 0);
      t.unref?.();
    }
  }
}

function markRunning(db, sourceId, atSec) {
  try {
    let prev = null;
    try { prev = JSON.parse(db.prepare('SELECT image_status FROM data_sources WHERE id = ?').get(sourceId)?.image_status || 'null'); } catch (_) { prev = null; }
    const st = prev && typeof prev === 'object' && !Array.isArray(prev) ? prev : {};
    db.prepare('UPDATE data_sources SET image_status = ? WHERE id = ?').run(JSON.stringify({ ...st, running: true, started_at: atSec }), sourceId);
  } catch (_) { /* a status line, never the pass */ }
}

/*
 * The pass's result on the card. While a follow-up pass is due (a newer sync came in) the running
 * mark stays, so the card keeps saying so instead of flickering to "done" between the two.
 */
function writeStatus(db, sourceId, summary) {
  try {
    if (!summary) return;
    const out = again.has(sourceId) ? { ...summary, running: true, started_at: summary.at } : summary;
    db.prepare('UPDATE data_sources SET image_status = ? WHERE id = ?').run(JSON.stringify(out), sourceId);
  } catch (_) { /* a status line, never the pass */ }
}

/** True while an image pass for this source is running or queued to run again in this process. */
const isRunning = (sourceId) => busy.has(sourceId) || again.has(sourceId) || queued.has(sourceId);

const shortUrl = (u) => (u.length > 120 ? u.slice(0, 117) + '...' : u);

/*
 * One URL: download, validate, and land it as a library item. Returns { contentId, outcome } where
 * outcome is 'unchanged' | 'added' | 'replaced' | 'shared'. Throws for a refused fetch or file.
 */
/*
 * Storage room promised to downloads in flight, per quota subject: each fetch is capped at the room
 * left MINUS what the others in flight may still write, so concurrent fetches cannot together pass
 * the plan's limit.
 */
const reserved = new Map();
async function fetchOne(db, row, m, live, url, owner) {
  const key = owner || `ws:${row.workspace_id}`;
  const { cap: maxBytes, limited } = maxBytesFor(owner, row.workspace_id, reserved.get(key) || 0);
  if (maxBytes <= 0) throw new ImageError('Not enough storage left on the plan for this image', 'quota');
  const hold = limited ? maxBytes : 0;   // only a limited plan has room to promise
  if (hold) reserved.set(key, (reserved.get(key) || 0) + hold);
  try { return await fetchOneWithin(db, row, m, live, url, owner, maxBytes); } finally {
    if (hold) {
      const left = (reserved.get(key) || 0) - hold;
      if (left > 0) reserved.set(key, left); else reserved.delete(key);
    }
  }
}

async function fetchOneWithin(db, row, m, live, url, owner, maxBytes) {
  const nowSec = Math.floor(Date.now() / 1000);
  // ⚠️ No validators while the item has a SYSTEM byte draft: they were stored for bytes that never
  // went live, and a 304 to them would keep the screens on the old picture for good. A person's
  // pending replace says nothing about the feed's bytes: validators as usual.
  const validators = live && m.status === 'ok' && !systemByteDraftOf(db, live) && (m.etag || m.last_modified) ? { etag: m.etag || null, lastModified: m.last_modified || null } : null;
  const got = await fetchImage(url, { validators, maxBytes });
  // A full answer (extra.fetched) REPLACES the validators, even with none: an old ETag kept past a
  // 200 that sent none would describe other bytes.
  const ok = (contentId, outcome, extra = {}) => {
    const fetched = extra.fetched ? 1 : 0;
    db.prepare(`UPDATE data_source_images SET content_id = ?, status = 'ok', last_error = NULL, fail_count = 0, checked_at = ?,
                  fetched_at = CASE WHEN ? = 1 THEN ? ELSE fetched_at END,
                  etag = CASE WHEN ? = 1 THEN ? ELSE etag END,
                  last_modified = CASE WHEN ? = 1 THEN ? ELSE last_modified END
                WHERE data_source_id = ? AND url_hash = ?`)
      .run(contentId, nowSec, fetched, nowSec, fetched, extra.etag || null, fetched, extra.lastModified || null, row.id, m.url_hash);
    return { contentId, outcome };
  };
  if (got.notModified) {
    if (!live) throw new ImageError('The image could not be fetched', 'not-modified');
    return ok(live.id, 'unchanged');
  }
  validateImage(got.buffer);
  const digest = crypto.createHash('sha256').update(got.buffer).digest('hex');
  const meta = { fetched: true, etag: got.etag, lastModified: got.lastModified };
  if (live && live.byte_digest === digest) {
    // Live already shows these bytes: a leftover SYSTEM byte draft is older, never to be published.
    dropByteDraft(db, live.id);
    return ok(live.id, 'unchanged', meta);
  }

  // The same bytes already managed for this workspace (another URL, another source): share it.
  const twin = db.prepare(`SELECT c.id FROM content c WHERE c.workspace_id = ? AND c.byte_digest = ?
                             AND c.id IN (SELECT content_id FROM data_source_images WHERE workspace_id = ? AND content_id IS NOT NULL)
                           ORDER BY c.created_at ASC LIMIT 1`).get(row.workspace_id, digest, row.workspace_id);
  // Replace in place only when this URL is the item's ONLY user: the bytes behind a shared item
  // belong to another URL too, and a replace would change that one's picture as well.
  const sharedLive = live && db.prepare('SELECT COUNT(*) AS n FROM data_source_images WHERE content_id = ? AND NOT (data_source_id = ? AND url_hash = ?)')
    .get(live.id, row.id, m.url_hash).n > 0;
  if (twin && (!live || twin.id !== live.id)) return { ...ok(twin.id, 'shared', meta), orphan: live && !sharedLive ? live.id : null };

  const staged = await stage(got.buffer);
  try {
    const file = { path: staged, size: got.buffer.length, originalname: displayName(row.slug, url) };
    if (live && !sharedLive) {
      // ⚠️ Never written over in place: replace bumps the revision so every screen re-caches it.
      // keepHistory: false. A feed that changes its picture hourly would otherwise pile up retained
      // versions under .history, which the storage quota (content.file_size) never sees. The id stays
      // the same, so players keep their reference and re-cache on the revision bump.
      //
      // approval: false. The picture is live data from the source, like the text bound next to it,
      // which is never held for review either (and a NEW address is ingested and shown at once). A
      // draft here had no reviewer, and the validators stored with it made the next pass a 304 that
      // kept the old picture on every screen until someone approved a draft nobody saw.
      const r = await require('../content-replace').replaceContentBytes({ content: live, file, actor: ACTOR, writer: null, reqOrIo: io, keepHistory: false, approval: false });
      if (r.status !== 200) throw new ImageError((r.body && r.body.error) || 'The image could not be stored', 'store');
      // Belt and braces: bytes that did not go live are not "replaced", and storing their validators
      // would turn the next pass into a 304. An error here makes the next pass fetch in full.
      if (r.body && r.body.draft) throw new ImageError('The new image is waiting for approval', 'draft');
      dropByteDraft(db, live.id);
      return ok(live.id, 'replaced', meta);
    }
    const content = await require('../content-ingest').ingestUploadedFile({ file, userId: owner, workspaceId: row.workspace_id });
    const slugTag = `data-source:${String(row.slug).toLowerCase()}`.slice(0, 40);
    try { dbOf().prepare('UPDATE content SET tags = ? WHERE id = ?').run(JSON.stringify(['data-source', slugTag]), content.id); } catch (_) { /* tags are a convenience */ }
    return ok(content.id, 'added', meta);
  } catch (e) {
    if (e && e.name === 'StorageWriteError' && typeof e.discard === 'function') e.discard();
    throw e;
  } finally {
    // ingest/replace rename the .part on success; anything left is ours to remove.
    fs.promises.unlink(staged).catch(() => { /* renamed or gone */ });
  }
}

/* ============================== cleanup ============================== */

/*
 * Library items this feature created that nothing points at any more. A URL is forgotten once no
 * field has shown it for graceSec (or its source is deleted); its item is deleted only when no other
 * URL maps to it, no field row shows it, and nothing else in the product uses it (a person may have
 * put it in a playlist or a slide by hand, in which case it stays, as an ordinary library item).
 */
function sweep({ now = Date.now() } = {}) {
  const db = dbOf();
  const nowSec = Math.floor(now / 1000);
  const out = { forgotten: 0, deleted: 0, kept: 0 };
  let stale = [];
  try {
    stale = db.prepare(`SELECT * FROM data_source_images m WHERE (m.last_seen_at < ?
                           OR NOT EXISTS (SELECT 1 FROM data_sources s WHERE s.id = m.data_source_id))
                           AND m.workspace_id NOT IN (SELECT id FROM workspaces WHERE origin_node_id IS NOT NULL)`).all(nowSec - LIMITS.graceSec);
  } catch (_) { return out; }
  for (const m of stale) {
    // A field still showing it (the last good image of a failing field) keeps it alive.
    if (m.content_id && !sourceGone(db, m.data_source_id)
        && db.prepare('SELECT 1 FROM data_source_image_fields WHERE data_source_id = ? AND content_id = ?').get(m.data_source_id, m.content_id)) continue;
    db.prepare('DELETE FROM data_source_images WHERE data_source_id = ? AND url_hash = ?').run(m.data_source_id, m.url_hash);
    out.forgotten++;
    if (m.content_id) {
      const r = retire(db, m.content_id);
      if (r === 'deleted') out.deleted++; else if (r === 'kept') out.kept++;
    }
  }
  // Never on a copied workspace: its rows are the primary's, and arrive (and leave) by replication.
  try {
    db.prepare(`DELETE FROM data_source_image_fields WHERE data_source_id NOT IN (SELECT id FROM data_sources)
                  AND workspace_id NOT IN (SELECT id FROM workspaces WHERE origin_node_id IS NOT NULL)`).run();
  } catch (_) { /* */ }
  return out;
}

function retire(db, contentId) {
  const c = db.prepare('SELECT * FROM content WHERE id = ?').get(contentId);
  if (!c) return 'gone';
  if (db.prepare('SELECT 1 FROM data_source_images WHERE content_id = ?').get(contentId)) return 'shared';
  if (db.prepare('SELECT 1 FROM data_source_image_fields f JOIN data_sources s ON s.id = f.data_source_id WHERE f.content_id = ?').get(contentId)) return 'shared';
  // The library's own "is this used anywhere" answer (lib/content-library.js REFERENCED_SQL), so a
  // place added there (a corporate slot's fallback, say) is honoured here without a second list.
  let used = true;
  try { used = !!require('../content-library').usageFor(db, [c])[c.id].in_use; } catch (_) { used = true; }
  if (used) return 'kept';
  const purge = require('../../routes/content').purgeContentRow;
  if (typeof purge !== 'function') return 'kept';
  const affected = db.transaction(() => purge(c))();
  try { require('../content-replace').pushDevices(io, affected || []); } catch (_) { /* */ }
  return 'deleted';
}

/* ============================== triggers ============================== */

/*
 * A slide was saved with a binding: fetch what it needs now rather than at the source's next sync,
 * from the source's cached data. Debounced per workspace, runs in the background, never throws.
 */
const pending = new Map();
function requestFor(workspaceId, { delayMs = 2000 } = {}) {
  if (!workspaceId || pending.has(workspaceId)) return;
  const t = setTimeout(() => {
    pending.delete(workspaceId);
    runFor(workspaceId).catch((e) => console.warn(`[data-source-images] ${e && e.message}`));
  }, delayMs);
  t.unref?.();
  pending.set(workspaceId, t);
}

async function runFor(workspaceId) {
  const db = dbOf();
  // Scale-out: a copied workspace's sources are fetched by its primary (service.js LOCAL_ROWS_SQL).
  if (copiedWorkspace(db, workspaceId)) return [];
  const rows = db.prepare('SELECT * FROM data_sources WHERE workspace_id = ?').all(workspaceId);
  const out = [];
  for (const row of rows) {
    let data = null;
    try { data = JSON.parse(row.cached_data || 'null'); } catch (_) { data = null; }
    if (!data) continue;
    out.push({ id: row.id, result: await passAndBump(row, data) });
  }
  return out;
}

/** One image pass outside a sync (save trigger, follow-up pass), bumping the slides it changed. */
async function passAndBump(row, data) {
  const r = await require('../outbound-ledger').withContext({ workspaceId: row.workspace_id }, () => syncImages(row, data));
  if (r && r.changedFields.length) require('./service').bumpDependentWidgets(row, Math.floor(Date.now() / 1000), r.changedFields, null, { strictlyAfter: true });
  return r;
}

let lastSweep = 0;
/** Called by the data-source poller each tick: the sweep at most every 10 minutes. */
function maybeSweep(now = Date.now()) {
  if (now - lastSweep < 10 * 60 * 1000) return null;
  lastSweep = now;
  try { return sweep({ now }); } catch (e) { console.warn(`[data-source-images] sweep: ${e && e.message}`); return null; }
}

function _reset() { reserved.clear(); busy.clear(); again.clear(); queued.clear(); sourceWindow.clear(); tenantWindow.clear(); tenantCache.clear(); lastSweep = 0; for (const t of pending.values()) clearTimeout(t); pending.clear(); }

module.exports = {
  LIMITS, IMAGE_MIMES, BINDING_RE,
  parseBinding, normalizeBinding, boundFields, applyToSlideConfig, fieldImages,
  syncImages, sweep, maybeSweep, requestFor, runFor, setIo, isRunning, hasImageWork, validateImage, checkUrl, urlHash, takeBudget, budgetUsed, tenantOf,
  _reset,
};
