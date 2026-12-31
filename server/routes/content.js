const express = require('express');
const { detachPlays } = require('../lib/detach-plays');
const router = express.Router();
// Abuse backstop (lib/backstop-limiter.js): already counted app-wide; here so this router is never unguarded.
router.use(require('../lib/backstop-limiter'));

// Smart playlists select content by rule, so any successful content write can change what they
// play. Notify once per write; lib/smart-playlist debounces per workspace and republishes only the
// playlists whose matches actually changed.
router.use((req, res, next) => {
  // Not upload chunks: they change nothing until finalize, and finalize notifies via content-ingest.
  if (req.method !== 'GET' && req.method !== 'HEAD' && !req.path.startsWith('/uploads') && !req.path.endsWith('/bundle-preview')) {
    res.on('finish', () => {
      if (res.statusCode < 400) require('../lib/smart-playlist').notifyContentChanged(req.workspaceId);
    });
  }
  next();
});
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const { db } = require('../db/database');
const { devicesPlayingContent } = require('../lib/devices-playing');
const upload = require('../middleware/upload');
const multer = require('multer');   // for MulterError only — the configured instance is `upload` above
const config = require('../config');
const { resolveWithin } = require('../lib/safe-path');
const { checkStorageLimit, checkRemoteUrl } = require('../middleware/subscription');
const { cleanUserText } = require('../middleware/sanitize');
const { PLATFORM_ROLES, ELEVATED_ROLES } = require('../middleware/auth');
// Phase 2.2b: workspace-aware access. Mirrors the pattern from devices.js.
const { denyReadOnly, resourceAccess, workspaceReachable } = require('../lib/tenancy');
// #73: the upload ingest (processing + insert) is now shared with the agency router.
const { ingestUploadedFile, deriveMediaMetadata } = require('../lib/content-ingest');
const uploadSession = require('../lib/upload-session');
const apiTok = require('../middleware/apiToken');   // QA pass 7: tokenRevokedSince
const subscriptionLimits = require('../middleware/subscription');
const htmlBundle = require('../lib/html-bundle');
const { finalizeUpload, sniffMime, readHead: readUploadHead, MIME_TO_EXT: UPLOAD_MIME_TO_EXT } = require('../lib/upload-sniff');
const { digestFile } = require('../lib/content-digest');
const { normalizeTags, normalizeMeta, parseTags, parseMeta } = require('../lib/content-tags');
const { unlinkIfUnreferenced, releaseMeshProvenance } = require('../lib/content-files');
const storageLocations = require('../lib/storage/locations');
const storageServe = require('../lib/storage/serve');
const revisionsLib = require('../lib/revisions');
const libraryLib = require('../lib/content-library');
// #1192 scoped roles: a person limited to some folders and playlists sees and changes only content in
// those folders (and below). Every list, search and by-id check in this file asks lib/resource-scope.
const rscope = require('../lib/resource-scope');
const audioTracks = require('../lib/content-audio-tracks');
// IPTV/HLS: the URL gates (server-fetched vs player-opened) and the live mime live
// in one place so the route, the PUT boundary and the tests share one definition.
const { LIVE_MIME, RTSP_MIME, HDMI_IN_MIME, LIVE_MIMES, validateRemoteUrl, validatePlayerOpenedUrl, validateRtspUrl, validateHdmiInUrl, looksLikeHlsUrl, looksLikeRtspUrl, classifyLiveUrl, CREDENTIAL_MASK, restoreMaskedSecrets, isSecretPathSegment } = require('../lib/remote-url');

// Multer captures file.originalname directly from the multipart filename header,
// bypassing sanitizeBody, so it is cleaned here instead.
//
// ⚠️ IT IS NO LONGER HTML-ESCAPED, AND THAT IS THE POINT. Escaping on the way in and again at the
// sink is double encoding, not defence: a file called `Q&A.jpg` was stored as `Q&amp;A.jpg` and
// shown to the operator as `Q&amp;A.jpg`. The name is stored as typed and escaped where it is
// rendered — every library sink already does. What is stripped is control characters, which is what
// actually matters for a value that reaches a log line and a Content-Disposition header.
//
// .normalize('NFC') first: macOS clients send NFD-decomposed filenames (an
// umlaut like "u" + combining diaeresis U+0308 instead of the precomposed
// "u-umlaut" U+00FC). Linux + most renderers expect NFC; without this, names
// like "Begrussungsscreens.jpg" arrive with the combining char floating and
// display as mojibake. Single-point fix - every user-facing filename storage
// site (POST /, POST /remote, POST /embed, PUT /:id rename) flows through
// safeFilename, so normalizing here covers all paths.
function safeFilename(name) {
  if (name === undefined || name === null || name === '') return cleanUserText('');
  // A number is taken as its digits; anything else (an object, an array, a boolean) is the
  // request's fault, answered as a 400 by lib/api-errors.js rather than a 500 from .normalize().
  const text = require('../lib/api-errors').asText(name);
  if (text === null) throw require('../lib/api-errors').badRequest('filename must be text');
  return cleanUserText(text.normalize('NFC'));
}

// validateRemoteUrl / validatePlayerOpenedUrl now live in ../lib/remote-url (imported
// above): both POST /remote and PUT /:id share the SSRF gate, and POST /hls + PUT /:id
// (for a video/hls row) use the player-opened gate that allows LAN addresses.

// List content in the caller's current workspace, plus any platform-template
// rows (workspace_id IS NULL) that are shared with all workspaces.
// Phase 2.2b: workspace-scoped. Cross-workspace visibility comes from
// switch-workspace, not a special list filter.
// folder_id filter: omit for everything; "root" or "" for root-level only; <uuid> for that folder.
router.get('/', (req, res) => {
  const envelope = req.query.envelope === '1';
  if (!req.workspaceId) return res.json(envelope ? { items: [], total: 0, limit: 0, offset: 0 } : []);
  const folder = req.query.folder;
  const folderId = req.query.folder_id;
  let sql = ' FROM content c WHERE (c.workspace_id = ? OR c.workspace_id IS NULL)';
  const params = [req.workspaceId];
  // #1192: a scoped person's library, search and paging are over their folders only.
  const inScope = rscope.contentSql(rscope.scopeFor(db, req, req.workspaceId), 'c');
  sql += inScope.sql;
  params.push(...inScope.params);
  // #157: by default hide expired/deactivated content (the "live" set). ?include_expired=1
  // returns everything so the library's "Show expired" view can surface + restore them.
  // The library's status filter (lib/content-library.js STATUS_SQL) decides liveness itself.
  const status = Object.prototype.hasOwnProperty.call(libraryLib.STATUS_SQL, req.query.status) ? req.query.status : null;
  if (status) {
    sql += ' AND ' + libraryLib.STATUS_SQL[status];
  } else if (req.query.include_expired !== '1' && req.query.include_expired !== 'true') {
    sql += ' AND ' + libraryLib.LIVE_SQL;
  }
  if (folder) { sql += ' AND c.folder = ?'; params.push(folder); }
  // #214: a text search (?q=) spans the whole workspace, not just the open folder —
  // "searching for a logo on page 1 shouldn't miss logos in another folder". When q is
  // absent we keep the folder-scoped browse behaviour (a folder shows its DIRECT items only).
  // ?q=a&q=b arrives as an array: search for the first one.
  const qRaw = Array.isArray(req.query.q) ? req.query.q[0] : req.query.q;
  const q = (typeof qRaw === 'string' ? qRaw : '').trim();
  if (!q && folderId !== undefined) {
    if (folderId === 'root' || folderId === '') {
      sql += ' AND c.folder_id IS NULL';
    } else {
      sql += ' AND c.folder_id = ?';
      params.push(folderId);
    }
  }
  if (q) {
    const esc = q.replace(/[\\%_]/g, (m) => '\\' + m);
    const tagQ = q.replace(/^#/, '').replace(/^tag:/i, '').trim().toLowerCase();
    if (q.startsWith('#') || /^tag:/i.test(q)) {
      sql += " AND c.tags LIKE ? ESCAPE '\\'";
      params.push('%"' + tagQ.replace(/[\\%_]/g, (m) => '\\' + m) + '"%');
    } else {
      sql += " AND (c.filename LIKE ? ESCAPE '\\' OR c.tags LIKE ? ESCAPE '\\' OR c.meta LIKE ? ESCAPE '\\')";
      const like = '%' + esc + '%';
      params.push(like, like, like);
    }
  }
  // #214: type filter. youtube (video/youtube) and web (any other remote_url) are split
  // out from plain uploaded video/image so the UI's four buckets map cleanly.
  switch (req.query.type) {
    case 'image':   sql += " AND c.mime_type LIKE 'image/%'"; break;
    // Live streams are their own bucket (operators need to find channels), so they
    // are excluded from the plain uploaded-video bucket and from the web-page bucket.
    case 'video':   sql += " AND c.mime_type LIKE 'video/%' AND c.mime_type NOT IN ('video/youtube','video/hls','video/rtsp','video/hdmi-in')"; break;
    case 'youtube': sql += " AND c.mime_type = 'video/youtube'"; break;
    case 'live':    sql += " AND c.mime_type IN ('video/hls','video/rtsp')"; break;
    case 'hdmi':    sql += " AND c.mime_type = 'video/hdmi-in'"; break;
    case 'hold':    sql += " AND c.mime_type = 'application/x-st-hold'"; break;
    case 'web':     sql += " AND c.remote_url IS NOT NULL AND c.mime_type NOT IN ('video/youtube','video/hls','video/rtsp','video/hdmi-in','application/x-st-hold')"; break;
    // HTML bundles are their own bucket: they are neither image nor video, and without a case here
    // they appear only under "all" — present in the library and unfindable.
    case 'audio':   sql += " AND c.mime_type LIKE 'audio/%'"; break;
    case 'bundle':  sql += " AND c.mime_type = '" + htmlBundle.BUNDLE_MIME + "'"; break;
    // default / 'all' / unknown: no type constraint
  }
  // The library's navigation scopes and usage filter (lib/content-library.js).
  if (req.query.scope === 'recent') sql += ` AND c.created_at >= strftime('%s','now') - ${libraryLib.RECENT_DAYS * 86400}`;
  if (req.query.scope === 'unused' || req.query.usage === 'unused') sql += ' AND NOT ' + libraryLib.REFERENCED_SQL;
  else if (req.query.usage === 'used') sql += ' AND ' + libraryLib.REFERENCED_SQL;
  // #214: whitelisted sort (never interpolate user input into ORDER BY). Default keeps the
  // legacy newest-first ordering. Every order ends on the id, so equal keys (a batch uploaded in
  // the same second, two files of one size) keep one order across pages instead of swapping.
  const SORTS = {
    date_desc: 'c.created_at DESC',
    date_asc:  'c.created_at ASC',
    name:      'c.filename COLLATE NOCASE ASC',
    name_desc: 'c.filename COLLATE NOCASE DESC',
    size:      'c.file_size DESC',
    size_asc:  'c.file_size ASC',
    type:      'c.mime_type ASC',
    type_desc: 'c.mime_type DESC',
    duration:  'c.duration_sec IS NULL, c.duration_sec ASC',
    duration_desc: 'c.duration_sec IS NULL, c.duration_sec DESC',
    dims:      '(c.width * c.height) IS NULL, (c.width * c.height) ASC',
    dims_desc: '(c.width * c.height) IS NULL, (c.width * c.height) DESC',
  };
  const sort = Object.hasOwn(SORTS, req.query.sort) ? SORTS[req.query.sort] : SORTS.date_desc;
  const order = ' ORDER BY ' + sort + ', c.id ASC';
  const limit = Math.min(parseInt(req.query.limit) || 100, 500);
  let offset = Math.max(parseInt(req.query.offset) || 0, 0);
  // A library link opens the page containing the item, using the same scope and stable sort.
  if (envelope && limit > 0 && typeof req.query.focus_id === 'string') {
    // security-ok(sql-dynamic): same fixed filter clauses and allowlisted SORTS as the page query, all filter values and the item id are bound.
    const hit = db.prepare('SELECT position FROM (SELECT c.id, ROW_NUMBER() OVER (' + order
      + ') - 1 AS position' + sql + ') WHERE id = ?').get(...params, req.query.focus_id);
    if (hit) offset = Math.floor(hit.position / limit) * limit;
  }
  const content = db.prepare('SELECT c.*' + sql + order + ' LIMIT ? OFFSET ?').all(...params, limit, offset);
  for (const c of content) {
    c.tags = parseTags(c.tags);
    c.meta = parseMeta(c.meta);
  }
  if (!envelope) return res.json(content);
  // The library page: the total for "Showing 8 of 24", and each row's usage and status inputs.
  const total = db.prepare('SELECT COUNT(*) AS n' + sql).get(...params).n;
  const usage = libraryLib.usageFor(db, content);
  const canvaErr = new Set(content.length ? db.prepare(`SELECT content_id FROM canva_links WHERE last_error IS NOT NULL AND content_id IN (${content.map(() => '?').join(',')})`).all(...content.map((c) => c.id)).map((r) => r.content_id) : []);
  for (const c of content) {
    c.usage = usage[c.id];
    c.has_draft = !!c.draft_json;
    c.sync_problem = canvaErr.has(c.id);
    delete c.draft_json;
  }
  res.json({ items: content, total, limit, offset });
});

// The counts beside the library's navigation (All content, Recently added, Unused).
router.get('/library-summary', (req, res) => {
  if (!req.workspaceId) return res.json({ all: 0, recent: 0, unused: 0, recent_days: libraryLib.RECENT_DAYS });
  res.json(libraryLib.summary(db, req.workspaceId, rscope.scopeFor(db, req, req.workspaceId)));
});

/*
 * Mint a short-lived preview of an HTML bundle for the dashboard.
 *
 * Authenticated, and checked against the caller's own workspace by checkContentWrite's read
 * sibling — a preview must not become a way to read another tenant's archive by uuid. The flatten
 * happens here so a broken bundle reports its reason to the operator who just uploaded it, rather
 * than 500ing inside an iframe where nobody sees it.
 */
router.post('/:id/bundle-preview', async (req, res) => {
  const content = db.prepare('SELECT * FROM content WHERE id = ?').get(req.params.id);
  if (!content) return res.status(404).json({ error: 'Content not found' });
  // #1192: outside the caller's scope reads exactly like an unknown id.
  if (!rscope.contentAllowed(db, req, content)) return res.status(404).json({ error: 'Content not found' });
  if (content.workspace_id && content.workspace_id !== req.workspaceId) {
    // Another tenant's id answers like an unknown one; 403 only for a workspace the caller can reach.
    if (!workspaceReachable(req, content.workspace_id)) return res.status(404).json({ error: 'Content not found' });
    return res.status(403).json({ error: 'Not your content' });
  }
  if (content.mime_type !== htmlBundle.BUNDLE_MIME || !content.filepath) {
    return res.status(400).json({ error: 'Not an HTML bundle' });
  }
  let safePath = path.resolve(config.contentDir, path.basename(content.filepath));
  if (!safePath.startsWith(path.resolve(config.contentDir))) return res.status(403).json({ error: 'Invalid path' });
  try {
    if (!fs.existsSync(safePath) && storageServe.storedElsewhere(content)) {
      safePath = await storageLocations.ensureLocalFile(content, 'asset');
      if (!safePath) return res.status(404).json({ error: 'Bundle not found' });
    }
    const { inlineBundleCached } = require('../lib/bundle-inline');
    const out = await inlineBundleCached(safePath, content.bundle_entry || 'index.html');
    const token = require('../lib/bundle-preview-store').put(content.id, out.html);
    res.json({ url: `/api/content/${content.id}/bundle-preview/${token}`, skipped: out.skipped, inlined: out.inlined });
  } catch (e) {
    res.status(e && e.status === 413 ? 413 : 500).json({ error: (e && e.message) || 'Bundle could not be rendered' });
  }
});

// Get folders list for the caller's current workspace.
router.get('/folders', (req, res) => {
  if (!req.workspaceId) return res.json([]);
  const inScope = rscope.contentSql(rscope.scopeFor(db, req, req.workspaceId), 'c');
  // security-ok(sql-dynamic): the only addition is lib/resource-scope's fixed fragment, its value bound.
  const folders = db.prepare(
    'SELECT c.folder AS folder, COUNT(*) as count FROM content c WHERE c.folder IS NOT NULL AND (c.workspace_id = ? OR c.workspace_id IS NULL)' + inScope.sql + ' GROUP BY c.folder ORDER BY c.folder'
  ).all(req.workspaceId, ...inScope.params);
  res.json(folders);
});

// Upload content
// #212: multi-file upload. Accept the new `files` field and keep the legacy single `file` field so
// older clients / API callers / the replace flow are unaffected.
//
// #317: the cap was 20 and nothing caught the refusal. Somebody uploading 160 photos from a party
// got an error with no number in it and no way to know what to do differently; they ended up
// dragging them in sixteen at a time. Two halves to that: the cap is higher now, and — the part
// that actually mattered — going over it says so. Multer rejects a field with too many files by
// throwing LIMIT_UNEXPECTED_FILE, which without a handler surfaces as a bare 500.
//
// The dashboard also splits a large selection into batches, so the cap is a backstop for direct API
// callers rather than something a person is meant to feel. It is not removed altogether: one
// request still has to fit in a proxy's body limit and finish inside its timeout.
const MAX_FILES_PER_UPLOAD = 60;
const uploadContentFiles = upload.fields([
  { name: 'files', maxCount: MAX_FILES_PER_UPLOAD },
  { name: 'file', maxCount: 1 },
]);

// Turn multer's own refusals into something the person reading the toast can act on. Without this
// every one of them was an unhandled error: not just the file count, but an oversized file too.
function uploadContentFilesGuarded(req, res, next) {
  uploadContentFiles(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_UNEXPECTED_FILE' || err.code === 'LIMIT_FILE_COUNT') {
        return res.status(400).json({
          error: `Too many files in one upload. The limit is ${MAX_FILES_PER_UPLOAD} per request — `
               + 'the dashboard splits larger selections automatically, so send them in batches if you are calling the API directly.',
        });
      }
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ error: fileTooLargeMessage(req), max_bytes: config.maxFileSize });
      }
      return res.status(400).json({ error: `Upload rejected: ${err.message}` });
    }
    return next(err);
  });
}
/*
 * ⚠️ MULTER HAS ALREADY WRITTEN EVERY BYTE BEFORE A ROUTE HANDLER RUNS. Each upload lands in
 * contentDir as `<uuid>.part`, and nothing sweeps those (upload-session sweeps only incoming/,
 * content-receive only `mesh-*`) and nothing counts them against an allowance. So every refusal a
 * handler makes AFTER multer must remove what multer wrote, or a 404 on a made-up content id
 * leaves 500 MB on disk for ever — at the route's rate limit, gigabytes a minute per user.
 * `files` defaults to everything on the request; the batch loop passes only the files it has not
 * ingested yet, because the ones before them are now rows and their bytes are live.
 */
function discardUploads(req, files = null) {
  const list = files || [
    ...(req.file ? [req.file] : []),
    ...(Array.isArray(req.files) ? req.files : Object.values(req.files || {}).flat()),
  ];
  for (const f of list) {
    // Every uploader on this router writes into contentDir; never unlink anything outside it.
    const staged = f && f.path ? resolveWithin(config.contentDir, f.path) : null;
    if (staged) { try { fs.unlinkSync(staged); } catch (_) { /* already gone */ } }
  }
}

/*
 * The checks that need no request body run BEFORE multer, so a caller who would be refused never
 * gets to put bytes on this disk at all. The post-multer handler repeats them (cheap) so it stays
 * correct on its own, and cleans up whatever it refuses.
 */
function uploadPreflight(req, res, next) {
  if (!req.workspaceId) return res.status(403).json({ error: 'No workspace context. Switch to a workspace before uploading.' });
  if (denyReadOnly(req, res)) return;
  next();
}

router.post('/', checkStorageLimit, uploadPreflight, uploadContentFilesGuarded, async (req, res) => {
  // Only ever arrays multer built (upload.fields caps each), checked as such rather than assumed, and
  // the total bounded again here so the ingest loop below never runs on a length nobody vetted.
  const field = (name) => (req.files && Array.isArray(req.files[name]) ? req.files[name] : []);
  const files = [...field('files'), ...field('file')];
  if (files.length > MAX_FILES_PER_UPLOAD + 1) {
    discardUploads(req);
    return res.status(400).json({ error: `Too many files in one upload (at most ${MAX_FILES_PER_UPLOAD}).` });
  }
  // Index of the first file NOT yet ingested; everything from here on is still a `.part` on disk.
  let next = 0;
  try {
    if (!req.workspaceId) { discardUploads(req); return res.status(403).json({ error: 'No workspace context. Switch to a workspace before uploading.' }); }
    if (denyReadOnly(req, res)) { discardUploads(req); return; }
    // QA pass 7: the API token may have been revoked while the files were arriving.
    if (apiTok.tokenRevokedSince(req)) { discardUploads(req); return res.status(401).json(apiTok.TOKEN_REVOKED_BODY); }
    if (files.length === 0) return res.status(400).json({ error: 'No file uploaded' });

    // #73: shared ingest - identical processing + insert for dashboard and agency uploads.
    const folderId = req.body.folder_id || null;
    // Validate the folder is in this workspace (PUT /:id and batch/move already do; upload did not,
    // so an upload could be filed under another workspace's folder id).
    if (folderId) {
      const target = db.prepare('SELECT workspace_id FROM content_folders WHERE id = ?').get(folderId);
      if (!target || target.workspace_id !== req.workspaceId) {
        discardUploads(req);
        return res.status(400).json({ error: 'Invalid folder_id for this workspace' });
      }
    }
    // #1192: a scoped person uploads into one of their folders, never the root or another folder.
    if (scopedFolderRefused(req, res, folderId)) { discardUploads(req); return; }

    /*
     * ⚠️ SNIFF THE WHOLE BATCH BEFORE INGESTING ANY OF IT. The loop used to stop at the first
     * unsupported file and answer 400 — but the files before it were already rows. The client saw a
     * failure, retried, and duplicated them; the files after it were left as `.part` orphans. A
     * wrong type is the common refusal and it is knowable from the head bytes alone, so it now
     * refuses the batch as a unit. (A zip that is not a valid bundle can still only be found out
     * inside ingest; the catch below at least removes the files that were never reached.)
     */
    for (const file of files) {
      let mime = null;
      try { mime = sniffMime(readUploadHead(file.path)); } catch (_) { mime = null; }
      if (!mime || !UPLOAD_MIME_TO_EXT[mime]) {
        discardUploads(req);
        return res.status(400).json({
          error: `${require('../lib/upload-sniff').unsupportedMessage(file.originalname, file.mimetype)} Nothing in this upload was added.`,
        });
      }
    }

    /*
     * A zip is only a bundle if its central directory says so, and that used to be found out inside
     * ingest: a refused bundle answered 400 while the files before it in the batch were already
     * rows (QA verify-g3). Validated here from the staged file, so the batch is refused as a unit.
     * Ingest validates again; it reads only the directory, never extracts.
     */
    for (const file of files) {
      let mime = null;
      try { mime = sniffMime(readUploadHead(file.path)); } catch (_) { mime = null; }
      if (mime !== 'application/zip') continue;
      const staged = resolveWithin(config.contentDir, file.path);
      try {
        if (!staged) throw Object.assign(new Error('Bundle file is unreadable'), { name: 'BundleError' });
        await htmlBundle.validateBundle(staged);
      } catch (err) {
        discardUploads(req);
        if (err && err.name === 'BundleError') {
          return res.status(400).json({ error: `${err.message} (${file.originalname || 'upload'}). Nothing in this upload was added.` });
        }
        throw err;
      }
    }

    // #1192: nothing a smart playlist outside a scoped person's reach would pick up.
    if (scopedCreateRefused(req, req.workspaceId, files.map((f) => uploadRowOf(f, folderId)))) {
      discardUploads(req);
      return res.status(403).json(rscope.smartPlaylistBody());
    }

    // gaps-6: the batch as a whole must fit the allowance (checkStorageLimit only saw usage before it).
    const over = subscriptionLimits.batchStorageRefusal(req.user.id, req.workspaceId, files);
    if (over) { discardUploads(req); return res.status(403).json(over); }

    const results = [];
    for (; next < files.length; next++) {
      results.push(await ingestUploadedFile({ file: files[next], userId: req.user.id, workspaceId: req.workspaceId, folderId }));
    }
    // Backward-compatible shape: a single upload still returns the content object (what
    // every existing caller reads); a multi-file upload returns the array of them.
    for (const c of results) { try { require('../lib/revisions').recordCurrent(db, 'content', c.id, { actor: require('../lib/releases').actorOf(req), summary: 'Uploaded' }); } catch (_) {} }
    res.status(201).json(results.length === 1 ? results[0] : results);
  } catch (err) {
    // files[next] was being ingested (ingest removes what it refuses); the rest were never reached.
    discardUploads(req, files.slice(next + 1));
    if (err && err.name === 'UnsupportedUploadError') return res.status(400).json({ error: err.message });
    // A refused HTML bundle (ratio, unsafe path, size): the validator's message is written for the user.
    if (err && err.name === 'BundleError') return res.status(400).json({ error: err.message });
    if (err && err.name === 'StorageWriteError') { err.discard(); return res.status(502).json({ error: err.message, code: 'STORAGE_WRITE_FAILED' }); }
    console.error('Upload error:', err);
    res.status(500).json({ error: 'Upload failed' });
  }
});

/* ================================================================================================
 * RESUMABLE UPLOADS — lib/upload-session.js holds the state and the bytes.
 *
 * ⚠️ WHY, in one measurement: a single-request upload must finish inside the shortest timeout
 * between the browser and this process. On prod that is Cloudflare's, and it is exactly 125s —
 * seven consecutive failures from one customer at 125.008-125.012s, while his 65 successes in the
 * same session peaked at 114.2s. He was inside a ten-second margin. The ceiling is not ours to
 * raise and it scales with file size; smaller requests are the fix, because each chunk gets its own
 * budget and a dropped connection costs one chunk instead of a gigabyte.
 *
 * The single-shot POST / above STAYS. API tokens, the agency portal and older dashboards use it,
 * and for a small file one request is simply better than five.
 * ============================================================================================= */

/** Everything below is a write to this workspace's library; one gate, applied the same way. */
function uploadSessionGate(req, res) {
  if (!req.workspaceId) {
    res.status(403).json({ error: 'No workspace context. Switch to a workspace before uploading.' });
    return false;
  }
  if (denyReadOnly(req, res)) return false;
  return true;
}

// Open a session. Answers with the chunk size the SERVER wants, so the limit can be tuned here
// without shipping a new dashboard.
/*
 * QA pass 9: the single-file limit, said once for both upload paths. On a self-hosted server the
 * person who can change it (a platform admin) is told how: MAX_FILE_SIZE, which takes a suffix
 * (5GB) and needs a restart. Everyone else, and every hosted tenant, gets the limit only.
 */
function fileTooLargeMessage(req) {
  const mb = Math.round(config.maxFileSize / 1048576);
  const limit = mb >= 1024 && mb % 1024 === 0 ? `${mb / 1024} GB` : `${mb} MB`;
  let msg = `That file is larger than the ${limit} limit for a single upload.`;
  if (config.selfHosted && req && req.user && PLATFORM_ROLES.includes(req.user.role)) {
    msg += ' To allow larger files, set MAX_FILE_SIZE on this server (for example MAX_FILE_SIZE=5GB) and restart it.';
  }
  return msg;
}

router.post('/uploads', checkStorageLimit, (req, res) => {
  if (!uploadSessionGate(req, res)) return;
  const { filename, size, folder_id: folderId } = req.body || {};

  const declared = Number(size);
  if (!filename || !Number.isFinite(declared) || declared <= 0) {
    return res.status(400).json({ error: 'filename and a positive size are required' });
  }
  if (declared > config.maxFileSize) {
    return res.status(413).json({ error: fileTooLargeMessage(req), max_bytes: config.maxFileSize });
  }

  /*
   * ⚠️ The storage allowance is checked against the DECLARED SIZE here, not merely against current
   * usage. checkStorageLimit alone refuses only once you are ALREADY at the limit, so a workspace
   * at 19.9GB of 20GB could start a 500MB upload and land at 20.4GB. Knowing the size up front is
   * the one advantage a session has over a stream, and this is what it buys.
   */
  /*
   * ⚠️ ...and against what this user's OTHER open sessions have already declared. Room counts only
   * finished rows, so without the reservation N parallel sessions each saw the same room and all
   * passed (see uploadSession.reservedBytes). The check and the INSERT below run in one synchronous
   * stretch with no await between them, so two concurrent creates cannot both see the same room.
   */
  const rawRoom = subscriptionLimits.storageRoomBytes(req.user.id, req.workspaceId);
  const reserved = rawRoom === null ? 0 : uploadSession.reservedBytes(req.user.id);
  const room = rawRoom === null ? null : rawRoom - reserved;
  if (room !== null && declared > room) {
    return res.status(403).json({
      error: reserved > 0
        ? 'This upload would exceed your storage allowance, counting uploads you already have in progress.'
        : 'This upload would exceed your storage allowance.',
      code: 'STORAGE_LIMIT',
      needed_bytes: declared,
      available_bytes: Math.max(0, room),
      reserved_bytes: reserved,
    });
  }

  if (folderId) {
    const target = db.prepare('SELECT workspace_id FROM content_folders WHERE id = ?').get(folderId);
    if (!target || target.workspace_id !== req.workspaceId) {
      return res.status(400).json({ error: 'Invalid folder_id for this workspace' });
    }
  }
  if (scopedFolderRefused(req, res, folderId || null)) return;

  const session = uploadSession.create({
    workspaceId: req.workspaceId, userId: req.user.id,
    filename, declaredSize: declared, folderId: folderId || null,
  });
  res.status(201).json({
    id: session.id,
    offset: 0,
    chunk_size: uploadSession.chunkSizeFor(session.declared_size),
    declared_size: session.declared_size,
  });
});

/*
 * Where is this upload up to?
 *
 * ⚠️ THE ENDPOINT THAT MAKES RESUME REAL. A client that reloaded, crashed, or closed its laptop
 * asks this and learns exactly where to continue — it needs to remember only the session id, and
 * the answer comes from the bytes on disk rather than from anything the client told us. Without
 * it, "resumable" would mean "retryable within one page session".
 */
router.head('/uploads/:id', (req, res) => {
  if (!req.workspaceId) return res.status(403).end();
  const session = uploadSession.get(req.params.id, req.workspaceId);
  if (!session) return res.status(404).end();
  res.set('Upload-Offset', String(uploadSession.offsetOf(session)));
  res.set('Upload-Length', String(session.declared_size));
  res.set('Cache-Control', 'no-store');
  res.status(204).end();
});

// A GET twin, because XHR/fetch in a browser cannot read headers from a 204 as conveniently as a
// body, and a resume prompt needs the filename to say what it is offering to resume.
router.get('/uploads/:id', (req, res) => {
  if (!req.workspaceId) return res.status(403).json({ error: 'No workspace context' });
  const session = uploadSession.get(req.params.id, req.workspaceId);
  if (!session) return res.status(404).json({ error: 'no such upload' });
  res.set('Cache-Control', 'no-store');
  res.json({
    id: session.id,
    filename: session.filename,
    offset: uploadSession.offsetOf(session),
    declared_size: session.declared_size,
    chunk_size: uploadSession.chunkSizeFor(session.declared_size),
    folder_id: session.folder_id,
  });
});

/*
 * Append one chunk. Raw bytes, `Upload-Offset` says where the client believes it is.
 *
 * express.raw rather than multer: this is a byte range, not a form. It also means no temp file and
 * no multipart parse per chunk.
 */
router.patch('/uploads/:id',
  express.raw({ type: () => true, limit: uploadSession.MAX_CHUNK_BYTES }),
  (req, res) => {
    if (!uploadSessionGate(req, res)) return;
    const session = uploadSession.get(req.params.id, req.workspaceId);
    if (!session) return res.status(404).json({ error: 'no such upload' });
    // QA pass 7: a token revoked while this chunk was arriving cannot add it, and cannot finish the upload.
    if (apiTok.tokenRevokedSince(req)) { uploadSession.discard(session); return res.status(401).json(apiTok.TOKEN_REVOKED_BODY); }

    const declaredOffset = Number(req.get('Upload-Offset'));
    if (!Number.isFinite(declaredOffset) || declaredOffset < 0) {
      return res.status(400).json({ error: 'Upload-Offset header is required' });
    }

    /*
     * express.raw leaves an already-parsed body alone, so a chunk sent as application/json arrives
     * as whatever JSON it was. An empty body is still `{}` (body-parser's default) and means "no
     * bytes", exactly as before; anything else that is not a Buffer is refused, not appended.
     */
    let chunk = null;
    if (Buffer.isBuffer(req.body)) chunk = req.body;
    else if (req.body != null && (typeof req.body !== 'object' || Array.isArray(req.body) || Object.keys(req.body).length > 0)) {
      return res.status(400).json({ error: 'Send the chunk as raw bytes (Content-Type: application/octet-stream)', offset: uploadSession.offsetOf(session) });
    }
    const result = uploadSession.append(session, declaredOffset, chunk);
    if (!result.ok) {
      // The refusal NAMES the offset, so a client that lost a response corrects itself in one
      // round trip instead of starting again.
      return res.status(result.status).json({ error: result.error, offset: result.offset });
    }
    res.set('Upload-Offset', String(result.offset));
    res.json({ offset: result.offset, complete: result.offset === session.declared_size });
  });

/*
 * Every byte has arrived: run the SAME ingest a single-shot upload runs.
 *
 * lib/content-ingest.ingestUploadedFile does the sniffing, bundle validation, ffprobe, thumbnails,
 * digest, row and plugin hook. Handing it a multer-shaped object is the entire integration — the
 * alternative, a parallel ingest for chunked uploads, is how two paths drift until only one of them
 * gets the next fix.
 */
router.post('/uploads/:id/finalize', async (req, res) => {
  if (!uploadSessionGate(req, res)) return;
  const session = uploadSession.get(req.params.id, req.workspaceId);
  if (!session) return res.status(404).json({ error: 'no such upload' });
  if (apiTok.tokenRevokedSince(req)) { uploadSession.discard(session); return res.status(401).json(apiTok.TOKEN_REVOKED_BODY); }

  const offset = uploadSession.offsetOf(session);
  if (!uploadSession.isComplete(session)) {
    // Not an error state the client cannot act on: tell it what is missing and let it send the rest.
    return res.status(409).json({
      error: `upload is incomplete: ${offset} of ${session.declared_size} bytes`,
      offset, declared_size: session.declared_size,
    });
  }

  /*
   * ⚠️ RE-CHECKED AT FINALIZE, against the bytes actually staged. The create-time check is a
   * reservation made against a number the client chose, and usage can move in between (another
   * upload finalized, a plan downgrade, an upload path that does not reserve). This is the last
   * moment before the bytes become a row, so it is the one check that cannot be raced past. The
   * session is discarded on refusal: the client forgets a completed session and starts a new one
   * on retry, so keeping it would only pin a reservation until the sweeper.
   */
  const room = subscriptionLimits.storageRoomBytes(session.user_id, session.workspace_id);
  if (room !== null && offset > room) {
    uploadSession.discard(session);
    return res.status(403).json({
      error: 'This upload would exceed your storage allowance.',
      code: 'STORAGE_LIMIT',
      needed_bytes: offset,
      available_bytes: Math.max(0, room),
    });
  }

  // #1192: the scope may have changed since the session opened; the folder must still be reachable.
  if (scopedFolderRefused(req, res, session.folder_id || null)) { uploadSession.discard(session); return; }
  // #1192: nor anything a smart playlist outside their reach would pick up (the bytes decide the type).
  if (scopedCreateRefused(req, session.workspace_id, [uploadRowOf({ path: uploadSession.partPath(session), originalname: session.filename }, session.folder_id)])) {
    uploadSession.discard(session);
    return res.status(403).json(rscope.smartPlaylistBody());
  }

  try {
    const content = await ingestUploadedFile({
      file: uploadSession.stageForIngest(session),
      userId: session.user_id,
      workspaceId: session.workspace_id,
      folderId: session.folder_id,
    });
    // The bytes now live under contentDir with a sniffed extension; the session row is spent.
    uploadSession.forget(session.id);
    try {
      require('../lib/revisions').recordCurrent(db, 'content', content.id,
        { actor: require('../lib/releases').actorOf(req), summary: 'Uploaded' });
    } catch (_) { /* revision history must not fail an upload */ }
    res.status(201).json(content);
  } catch (err) {
    /*
     * The bucket refused the bytes (lib/storage). The upload itself is intact, so it is NOT thrown
     * away: the asset goes back into the session as its part file and the client may simply retry
     * the finalize once the operator has fixed the profile. Nothing was inserted.
     */
    if (err && err.name === 'StorageWriteError') {
      const [asset, ...rest] = err.files || [];
      try { fs.renameSync(asset, uploadSession.partPath(session)); } catch (_) { uploadSession.discard(session); }
      for (const f of rest) { try { fs.unlinkSync(f); } catch (_) { /* already gone */ } }
      return res.status(502).json({ error: err.message, code: 'STORAGE_WRITE_FAILED', retryable: true });
    }
    /*
     * ⚠️ The part file goes on an unsupported type, and only then. finalizeUpload already unlinked
     * whatever it rejected, so leaving the row would strand a session pointing at nothing — and
     * keeping it would invite a client to retry a finalize that can never succeed.
     */
    uploadSession.discard(session);
    if (err && (err.name === 'UnsupportedUploadError' || err.name === 'BundleError')) return res.status(400).json({ error: err.message });
    console.error('Resumable finalize error:', err);
    res.status(500).json({ error: 'Upload failed' });
  }
});

// Give up on an upload. Idempotent: a client that already forgot gets the same answer.
router.delete('/uploads/:id', (req, res) => {
  if (!uploadSessionGate(req, res)) return;
  const session = uploadSession.get(req.params.id, req.workspaceId);
  if (session) uploadSession.discard(session);
  res.json({ ok: true });
});

// Add remote URL content
// The library's destination for a no-bytes item (remote URL, YouTube, live stream, HDMI input, hold):
// a folder of THIS workspace, or the root. Same rule as an upload's folder_id. Returns
// { ok, folderId } or sends the 400 itself.
/*
 * #1192: whether a scoped person may add content to this folder of the request's workspace (null =
 * the root). Sends 403 scope_folder_required and returns true when not. Everyone else: false.
 */
function scopedFolderRefused(req, res, folderId) {
  const scope = rscope.scopeFor(db, req, req.workspaceId);
  if (!scope || (folderId && scope.folders.has(String(folderId)))) return false;
  res.status(403).json(rscope.folderRequiredBody());
  return true;
}

function bodyFolder(req, res) {
  const folderId = (req.body && req.body.folder_id) || null;
  if (scopedFolderRefused(req, res, folderId)) return { ok: false };
  if (!folderId) return { ok: true, folderId: null };
  const target = db.prepare('SELECT workspace_id FROM content_folders WHERE id = ?').get(String(folderId));
  if (!target || target.workspace_id !== req.workspaceId) {
    res.status(400).json({ error: 'Invalid folder_id for this workspace' });
    return { ok: false };
  }
  return { ok: true, folderId: String(folderId) };
}

router.post('/remote', checkRemoteUrl, (req, res) => {
  try {
    if (!req.workspaceId) return res.status(403).json({ error: 'No workspace context. Switch to a workspace before adding remote content.' });
    if (denyReadOnly(req, res)) return;
    const dest = bodyFolder(req, res);
    if (!dest.ok) return;
    const { url, name, mime_type } = req.body;
    if (!url) return res.status(400).json({ error: 'url is required' });
    const urlErr = validateRemoteUrl(url);
    if (urlErr) return res.status(urlErr.status).json({ error: urlErr.error });

    const id = uuidv4();
    const filename = name || url.split('/').pop()?.split('?')[0] || 'remote_content';
    const mimeType = mime_type || (url.match(/\.(mp4|webm|mkv|avi|mov)/i) ? 'video/mp4' : 'image/jpeg');
    if (scopedCreateRefused(req, req.workspaceId, [{ filename: safeFilename(filename), mime_type: mimeType, folder_id: dest.folderId }])) {
      return res.status(403).json(rscope.smartPlaylistBody());
    }

    db.prepare(`
      INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, file_size, remote_url, folder_id)
      VALUES (?, ?, ?, ?, '', ?, 0, ?, ?)
    `).run(id, req.user.id, req.workspaceId, safeFilename(filename), mimeType, url, dest.folderId);

    const content = db.prepare('SELECT * FROM content WHERE id = ?').get(id);
    try { require('../lib/revisions').recordCurrent(db, 'content', content.id, { actor: require('../lib/releases').actorOf(req), summary: 'Added' }); } catch (_) {}
    res.status(201).json(content);
  } catch (err) {
    console.error('Remote URL add error:', err);
    res.status(500).json({ error: 'Failed to add remote URL' });
  }
});

// Add YouTube content (available to all plans - no storage used)
router.post('/youtube', async (req, res) => {
  try {
    if (!req.workspaceId) return res.status(403).json({ error: 'No workspace context. Switch to a workspace before adding YouTube content.' });
    if (denyReadOnly(req, res)) return;
    const dest = bodyFolder(req, res);
    if (!dest.ok) return;
    const { url, name } = req.body;
    if (!url) return res.status(400).json({ error: 'url is required' });
    if (typeof url !== 'string') return res.status(400).json({ error: 'Invalid YouTube URL' });

    // Extract YouTube video ID from various URL formats
    const videoId = extractYoutubeId(url);
    if (!videoId) return res.status(400).json({ error: 'Invalid YouTube URL' });

    // Fetch title + aspect from YouTube oEmbed, queried with the ORIGINAL url so a
    // /shorts/ link reports its true vertical dimensions. A Short is detected from
    // the /shorts/ URL form OR portrait oEmbed dims (height > width). We persist that
    // as st_aspect=vertical on the embed URL so every player can render it 9:16
    // without re-querying oEmbed on each loop (remote_url is the only signal players
    // get; the /shorts/ origin is otherwise lost after ingest). YouTube ignores the
    // unknown param, and players read the video id — not the full URL — for the embed.
    let filename = typeof name === 'string' ? name : '';
    let isVertical = /\/shorts\//i.test(url);
    try {
      const oembedRes = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`);
      if (oembedRes.ok) {
        const oembed = await oembedRes.json();
        if (!filename) filename = oembed.title;
        if (oembed.height && oembed.width && Number(oembed.height) > Number(oembed.width)) isVertical = true;
      }
    } catch {}
    if (!filename) filename = `YouTube: ${videoId}`;
    if (scopedCreateRefused(req, req.workspaceId, [{ filename: safeFilename(filename), mime_type: 'video/youtube', folder_id: dest.folderId }])) {
      return res.status(403).json(rscope.smartPlaylistBody());
    }

    const id = uuidv4();
    const embedUrl = `https://www.youtube.com/embed/${videoId}?autoplay=1&mute=1&controls=0&rel=0&modestbranding=1&loop=1&playlist=${videoId}&enablejsapi=1${isVertical ? '&st_aspect=vertical' : ''}`;
    // thumbnail_path is a REMOTE URL here; the /api/content/:id/thumbnail route proxies
    // remote thumbnails server-side (so this isn't a local-file path). Future option for
    // CDN independence: download the thumbnail at ingest into contentDir + backfill
    // existing rows, then this would store a local filename like image uploads do.
    const thumbnailUrl = `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;

    db.prepare(`
      INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, file_size, remote_url, thumbnail_path, folder_id)
      VALUES (?, ?, ?, ?, '', 'video/youtube', 0, ?, ?, ?)
    `).run(id, req.user.id, req.workspaceId, safeFilename(filename), embedUrl, thumbnailUrl, dest.folderId);

    const content = db.prepare('SELECT * FROM content WHERE id = ?').get(id);
    try { require('../lib/revisions').recordCurrent(db, 'content', content.id, { actor: require('../lib/releases').actorOf(req), summary: 'Added' }); } catch (_) {}
    res.status(201).json(content);
  } catch (err) {
    console.error('YouTube add error:', err);
    res.status(500).json({ error: 'Failed to add YouTube video' });
  }
});

// Add a live stream (IPTV / camera). Same shape as YouTube: a URL the PLAYER opens on
// the LAN. The SERVER NEVER FETCHES IT — no HEAD/GET here (that would be both SSRF and
// a WAN pull of a 24/7 stream across every screen). We trust the URL SHAPE; a junk
// stream fails to a skip on the player. An http(s) .m3u8 becomes video/hls (all players);
// an rtsp:// URL becomes video/rtsp (Android/ExoPlayer only — the deviceSocket strip keeps
// it off screens that cannot open rtsp). hdmi://<port> becomes video/hdmi-in: the screen's own HDMI
// input, Android TV boxes that have one only. Private / .local hosts and rtsp credentials are
// allowed because the screen, not the server, opens the URL on its own LAN.
// A name for a stream added without one: the last path segment, else the host. Never a secret:
// rtsp://admin:secret@10.0.0.5 used to be named "admin:secret@10.0.0.5", and a UniFi share link
// (rtsps://nvr:7441/<token>) would have been named after the token that opens it.
function defaultStreamName(url) {
  try {
    const u = new URL(String(url).trim());
    const seg = (u.pathname || '').split('/').filter(Boolean).pop();
    const name = seg && !isSecretPathSegment(seg) ? decodeURIComponent(seg) : '';
    return name || u.hostname || 'Live stream';
  } catch (_) { return 'Live stream'; }
}

router.post('/hls', (req, res) => {
  try {
    if (!req.workspaceId) return res.status(403).json({ error: 'No workspace context. Switch to a workspace before adding a live stream.' });
    if (denyReadOnly(req, res)) return;
    const dest = bodyFolder(req, res);
    if (!dest.ok) return;
    const { url, name } = req.body;
    if (!url) return res.status(400).json({ error: 'url is required' });
    const kind = classifyLiveUrl(url);
    if (kind.error) return res.status(kind.error.status).json({ error: kind.error.error });
    const selfSigned = kind.mime === RTSP_MIME && !!req.body.tls_self_signed ? 1 : 0;
    const fisheyeSettings = req.body.fisheye ? require('../lib/fisheye').normalize(req.body.fisheye) : null;

    const id = uuidv4();
    const filename = name || defaultStreamName(url);
    if (scopedCreateRefused(req, req.workspaceId, [{ filename: safeFilename(filename), mime_type: kind.mime, folder_id: dest.folderId }])) {
      return res.status(403).json(rscope.smartPlaylistBody());
    }
    // filepath '' + file_size 0 like YouTube: no bytes stored, no storage counted.
    // duration_sec on the CONTENT stays null (unknown / infinite) — DWELL is set per
    // playlist item.
    db.prepare(`
      INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, file_size, remote_url, folder_id, tls_self_signed, fisheye)
      VALUES (?, ?, ?, ?, '', ?, 0, ?, ?, ?, ?)
    `).run(id, req.user.id, req.workspaceId, safeFilename(filename), kind.mime, url, dest.folderId, selfSigned,
      fisheyeSettings && kind.mime !== HDMI_IN_MIME ? JSON.stringify(fisheyeSettings) : null);

    const content = db.prepare('SELECT * FROM content WHERE id = ?').get(id);
    try { require('../lib/revisions').recordCurrent(db, 'content', content.id, { actor: require('../lib/releases').actorOf(req), summary: 'Added' }); } catch (_) {}
    res.status(201).json(content);
  } catch (err) {
    console.error('HLS add error:', err);
    res.status(500).json({ error: 'Failed to add live stream' });
  }
});

// Add a HOLD (lib/hold-item.js): an item that shows nothing new for its duration — blank, or the
// previous item's last frame. No bytes and no URL to check: the mode is the whole item.
router.post('/hold', (req, res) => {
  try {
    if (!req.workspaceId) return res.status(403).json({ error: 'No workspace context. Switch to a workspace before adding a hold.' });
    if (denyReadOnly(req, res)) return;
    const dest = bodyFolder(req, res);
    if (!dest.ok) return;
    const { HOLD_MIME, HOLD_MODES, holdUrl } = require('../lib/hold-item');
    const mode = req.body && req.body.mode ? String(req.body.mode) : 'blank';
    if (!HOLD_MODES.includes(mode)) return res.status(400).json({ error: `mode must be one of: ${HOLD_MODES.join(', ')}` });
    if (require('../lib/api-errors').notTextField(req.body, ['name'])) return res.status(400).json({ error: 'name must be text', field: 'name' });
    const name = (req.body && req.body.name && String(req.body.name).trim()) || (mode === 'freeze' ? 'Hold (freeze frame)' : 'Hold (blank)');
    if (scopedCreateRefused(req, req.workspaceId, [{ filename: safeFilename(name), mime_type: HOLD_MIME, folder_id: dest.folderId }])) {
      return res.status(403).json(rscope.smartPlaylistBody());
    }
    const id = uuidv4();
    db.prepare(`
      INSERT INTO content (id, user_id, workspace_id, filename, filepath, mime_type, file_size, remote_url, folder_id)
      VALUES (?, ?, ?, ?, '', ?, 0, ?, ?)
    `).run(id, req.user.id, req.workspaceId, safeFilename(name), HOLD_MIME, holdUrl(mode), dest.folderId);
    const content = db.prepare('SELECT * FROM content WHERE id = ?').get(id);
    try { require('../lib/revisions').recordCurrent(db, 'content', content.id, { actor: require('../lib/releases').actorOf(req), summary: 'Added' }); } catch (_) {}
    res.status(201).json(content);
  } catch (err) {
    console.error('Hold add error:', err);
    res.status(500).json({ error: 'Failed to add hold' });
  }
});

function extractYoutubeId(url) {
  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/v\/|youtube\.com\/shorts\/)([a-zA-Z0-9_-]{11})/,
    /^([a-zA-Z0-9_-]{11})$/ // bare video ID
  ];
  for (const p of patterns) {
    const m = url.match(p);
    if (m) return m[1];
  }
  return null;
}

// Phase 2.2b: workspace-aware access. Mirrors the device check pattern.
// Platform-template content (workspace_id IS NULL) is readable by anyone
// and writable only by platform_admin.
//
// ⚠️ CONTENT OF A WORKSPACE THE CALLER CANNOT REACH IS "NOT FOUND", THE SAME ANSWER AS AN UNKNOWN
//    ID. A 403 there told the caller the id exists in some other tenant (#1034 for widgets). 403 is
//    kept only where the caller can see the item and their role cannot change it (read-only
//    member, a platform template without platform_admin, the corporate guard).
function contentNotFound(res) {
  res.status(404).json({ error: 'Content not found' });
  return null;
}

// Can the caller see this row at all? A platform template is visible to everyone.
function contentVisible(req, content) {
  if (!rscope.contentAllowed(db, req, content)) return false;   // #1192: outside the scope = not found
  return !content.workspace_id || workspaceReachable(req, content.workspace_id);
}

function checkContentRead(req, res) {
  const content = db.prepare('SELECT * FROM content WHERE id = ?').get(req.params.id);
  if (!content) return contentNotFound(res);
  // Platform-template row: readable by anyone authenticated.
  if (!content.workspace_id) return content;
  const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(content.workspace_id);
  const ctx = ws && resourceAccess(req, ws);
  if (!ctx) return contentNotFound(res);
  if (!rscope.contentAllowed(db, req, content)) return contentNotFound(res);   // #1192
  return content;
}

function checkContentWrite(req, res) {
  const content = db.prepare('SELECT * FROM content WHERE id = ?').get(req.params.id);
  if (!content) return contentNotFound(res);
  // Platform-template row: only platform_admin may write.
  if (!content.workspace_id) {
    if (!PLATFORM_ROLES.includes(req.user.role)) {
      res.status(403).json({ error: 'Platform admin required to modify shared content' }); return null;
    }
    return content;
  }
  const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(content.workspace_id);
  const ctx = ws && resourceAccess(req, ws);
  if (!ctx) return contentNotFound(res);
  if (!rscope.contentAllowed(db, req, content)) return contentNotFound(res);   // #1192
  // Workspace_viewer is read-only; acting-as (platform_admin or org owner/admin) and editor/admin pass.
  if (!ctx.actingAs && ctx.workspaceRole === 'workspace_viewer') {
    res.status(403).json({ error: 'Read-only access' }); return null;
  }
  /*
   * ⚠️ CORPORATE: media head office's playlist plays (directly, through a child, as a slot
   * fallback, or still in its published copy) may be changed only by a corporate author. Every
   * caller of this helper mutates — PUT, replace (same id, new bytes), subtitle, delete — and the
   * delete would otherwise cascade the item out of the corporate playlist.
   */
  try { require('../lib/corporate/guard').assertMediaWritable(req, 'content', content.id); } catch (e) {
    if (require('../lib/corporate/guard').send(res, e, req)) return null;
    throw e;
  }
  return content;
}

// #213: boolean form of checkContentWrite for batch paths (no res side effects). True if
// req.user may modify this content row. Mirrors checkContentWrite's authorization exactly.
function contentWritable(req, content) {
  if (!content) return false;
  if (!content.workspace_id) return PLATFORM_ROLES.includes(req.user.role);
  const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(content.workspace_id);
  const ctx = ws && resourceAccess(req, ws);
  if (!ctx) return false;
  if (!rscope.contentAllowed(db, req, content)) return false;   // #1192
  if (!ctx.actingAs && ctx.workspaceRole === 'workspace_viewer') return false;
  // CORPORATE: same rule as checkContentWrite (batch delete / move of head office's media).
  try { require('../lib/corporate/guard').assertMediaWritable(req, 'content', content.id); } catch (e) {
    if (e && e.name === 'CorporateError') return false;
    throw e;
  }
  return true;
}

// GHSA-rvxj 9.1: in a workspace that requires review, deleting content a published playlist plays is
// a change to live playback, made with no reviewer: purgeContentRow scrubs it out of the published
// copies and pushes the screens. So only someone who could approve it (a reviewer or a workspace
// admin, release-policy.mayChangeLiveUnreviewed) may; an editor removes it from the playlist and
// publishes that through review. Returns the refusal message, or null. ⚠️ Callers ask BEFORE any
// side effect: the batch route asks for every id before it deletes one.
function liveDeleteRefusal(req, content) {
  if (!content) return null;
  return require('../lib/release-policy').liveDeleteRefusal(db, { workspaceId: content.workspace_id, kind: 'content', id: content.id, label: content.filename, user: req.user });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// #213: shared single-row teardown used by DELETE /:id and POST /batch/delete. Removes the
// row's files, scrubs it from published snapshots in its workspace, deletes the row (cascades
// playlist_items). Returns the device ids whose playlists referenced it so the caller can push
// updates. Pure DB+FS, no HTTP. `content.id` MUST be a validated UUID (LIKE scrub) and the
// caller MUST have authorized the write. File unlinks are wrapped so they never throw.
/*
 * ⚠️ CORPORATE (spec §3.4). The same scrub for what a mandated screen plays, which no snapshot holds
 * whole: a corporate playlist's published_composable (its items, and its slots' fallbacks) and every
 * cached composition. Each scrubbed playlist's published_rev moves, so any composition built from the
 * old copy is stale on its next read; the cache rows naming the content are dropped outright. The
 * screens of a scrubbed store fill are added to `affected`: they never resolve to the fill itself.
 */
function scrubCorporate(id, workspaceId, affected, scrubbed) {
  try {
    const probe = require('../lib/corporate/schema-probe');
    if (!probe.hasColumn(db, 'playlists', 'published_composable')) return;
    // ⚠️ `scrubbed` (the snapshots the caller just rewrote) is passed in rather than re-queried: by now
    // those snapshots no longer contain the id, so a LIKE here would find none of them.
    const touched = new Set(scrubbed || []);
    for (const pl of db.prepare('SELECT id, published_composable FROM playlists WHERE workspace_id = ? AND published_composable LIKE ?').all(workspaceId, `%${id}%`)) {
      let list;
      try { list = JSON.parse(pl.published_composable); } catch (_) { continue; }
      if (!Array.isArray(list)) continue;
      let changed = false;
      const out = [];
      for (const el of list) {
        if (el && el.__slot) {
          if (el.fallback && el.fallback.content_id === id) { out.push({ ...el, fallback: null }); changed = true; } else out.push(el);
        } else if (el && el.content_id === id) { changed = true; } else out.push(el);
      }
      if (changed) { db.prepare('UPDATE playlists SET published_composable = ? WHERE id = ?').run(JSON.stringify(out), pl.id); touched.add(pl.id); }
    }
    // Every playlist whose published copy named it (snapshot or composable) moves its rev, so any
    // composition built from the old copy is stale on its next read.
    const bump = db.prepare('UPDATE playlists SET published_rev = published_rev + 1 WHERE id = ?');
    const fills = require('../lib/corporate/fills');
    for (const pid of touched) {
      bump.run(pid);
      // A store's slot content: its screens resolve to head office's playlist, never to the fill.
      for (const d of fills.devicesPlayingFill(db, pid)) affected.push(d);
    }
    db.prepare('DELETE FROM corporate_compositions WHERE snapshot LIKE ?').run(`%${id}%`);
  } catch (e) { console.warn(`[content] corporate scrub failed for ${id}: ${e && e.message}`); }
}

function purgeContentRow(content) {
  const id = content.id;
  // Copies in storage backends (lib/storage): their rows go with the content row, in this
  // transaction; the objects go after it commits, refcounted against what survives.
  const storedCopies = storageLocations.locationsOf(id);
  unlinkIfUnreferenced(content.filepath, id, 'filepath');
  unlinkIfUnreferenced(content.thumbnail_path, id, 'thumbnail_path');
  unlinkIfUnreferenced(content.subtitle_url, id, 'subtitle_url'); // #216 sidecar (no-op pre-#216)
  audioTracks.removeAllForContent(id); // visitor audio sync: per-language narration tracks + their files
  // 3.0 TV-safe copies of a tall video (lib/video-variants.js): named per content id, never shared.
  try { require('../lib/video-variants').removeFor(id); } catch (_) { /* the orphan sweep gets them */ }
  // Image-as-video copies are revision-bound cache files too; remove them with the source image.
  try { require('../lib/image-as-video-variants').removeFor(id); } catch (_) { /* the orphan sweep gets them */ }
  try { require('../lib/sssp3-fit-rendition').removeFor(id); } catch (_) { /* the orphan sweep gets them */ }
  // The first-frame still of a video (lib/video-poster.js): a cache file of this row only.
  try { require('../lib/video-poster').removeFor(id); } catch (_) { /* the orphan sweep gets it */ }

  /*
   * ⚠️ And the provenance row goes with it, because nothing else will take it. The table declares
   * no FOREIGN KEY, so the cascade that removes playlist_items does not reach it — the row would
   * survive pointing at a deleted content id, and the next push of that asset would find it,
   * conclude the bytes are merely missing, transfer the whole file again and charge the operator's
   * allowance a second time for storage they had already paid for and then reclaimed.
   */
  releaseMeshProvenance(id);

  // Resolved: a device that INHERITS the playlist holding this content has no copy of the id on
  // its row, so joining on devices.playlist_id would leave exactly those screens showing content
  // that no longer exists on disk.
  const affected = db.prepare(`
    SELECT DISTINCT d.id as device_id FROM devices d
    JOIN device_resolved_playlist r ON r.device_id = d.id
    JOIN playlists p ON r.playlist_id = p.id
    JOIN playlist_items pi ON pi.playlist_id = p.id
    WHERE pi.content_id = ?
  `).all(id).map(r => r.device_id);

  const snapshotPlaylists = db.prepare(
    "SELECT id, published_snapshot FROM playlists WHERE workspace_id = ? AND published_snapshot LIKE ?"
  ).all(content.workspace_id, `%${id}%`);
  const scrubbed = [];
  for (const pl of snapshotPlaylists) {
    try {
      const items = JSON.parse(pl.published_snapshot);
      const filtered = items.filter(item => item.content_id !== id);
      if (filtered.length !== items.length) {
        db.prepare('UPDATE playlists SET published_snapshot = ? WHERE id = ?').run(JSON.stringify(filtered), pl.id);
        require('../lib/corporate/digest').followSnapshot(db, pl.id, pl.published_snapshot, JSON.stringify(filtered));
        scrubbed.push(pl.id);
        // ⚠️ The snapshot, not playlist_items, is what screens play. A smart playlist (or a parent
        // that flattened one) holds this content with no playlist_items row, so the join above misses
        // its screens; and the later smart refresh rebuilds a list identical to this scrubbed one, so
        // it pushes nothing either. Push from here.
        for (const r of db.prepare('SELECT device_id FROM device_resolved_playlist WHERE playlist_id = ?').all(pl.id)) affected.push(r.device_id);
      }
    } catch (e) { /* corrupt snapshot, skip */ }
  }
  scrubCorporate(id, content.workspace_id, affected, scrubbed);

  // Audit F22: the history goes with the row - submissions BEFORE revisions (FK), not swallowed.
  revisionsLib.deleteHistoryRows(db, 'content', id);
  db.prepare('DELETE FROM content WHERE id = ?').run(id);
  // A Canva link would otherwise outlive its item (foreign_keys is off in production).
  try { db.prepare('DELETE FROM canva_links WHERE content_id = ?').run(id); } catch (_) { /* table absent in an old test schema */ }
  storageLocations.deleteLocationRows(id);
  storageLocations.queueRelease(storedCopies);
  // ⚠️ Its own try: a filesystem error must never skip (or be mistaken for) the DB work above.
  try { revisionsLib.removeRetainedFiles(id); }
  catch (e) { console.warn(`[content] could not remove retained history for ${id}: ${e.message}`); }
  // A screen playing the content AND a scrubbed snapshot playlist was listed twice.
  return [...new Set(affected)];
}

// #213: push a playlist refresh to a set of device ids (deduped). Silent on any failure.
function pushContentUpdates(req, deviceIds) {
  try {
    const io = req.app.get('io');
    if (!io) return;
    const { buildPlaylistPayload } = require('../ws/deviceSocket');
    const commandQueue = require('../lib/command-queue');
    const deviceNs = io.of('/device');
    for (const id of new Set(deviceIds)) {
      commandQueue.queueOrEmitPlaylistUpdate(deviceNs, id, buildPlaylistPayload);
    }
  } catch (e) { /* silent */ }
}

// #213: batch delete. Validates + authorizes EVERY id first (the whole batch is rejected if any id is
// malformed/missing/forbidden). Then one short transaction per item, with the loop free in between: one
// transaction for up to 500 items stopped every player and dashboard until it finished. A failure
// partway leaves whole items deleted and whole items untouched, and says how many.
router.post('/batch/delete', async (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids : null;
  if (!ids || ids.length === 0) return res.status(400).json({ error: 'ids must be a non-empty array' });
  if (ids.length > 500) return res.status(400).json({ error: 'Too many items (max 500 per batch)' });

  const rows = [];
  for (const id of ids) {
    if (typeof id !== 'string' || !UUID_RE.test(id)) return res.status(400).json({ error: `Invalid content ID: ${id}` });
    const content = db.prepare('SELECT * FROM content WHERE id = ?').get(id);
    if (!content || !contentVisible(req, content)) return res.status(404).json({ error: `Content not found: ${id}` });
    if (!contentWritable(req, content)) return res.status(403).json({ error: `Access denied for content: ${id}` });
    const refusal = liveDeleteRefusal(req, content);
    if (refusal) return res.status(403).json({ error: refusal, code: 'review_required', id });
    rows.push(content);
  }
  // #1192: refused as a whole, before anything is deleted.
  if (scopedDeleteRefused(req, rows)) return res.status(409).json(contentInUseBody());

  const affected = new Set();
  let deleted = 0;
  try {
    for (const { id } of rows) {
      await detachPlays(db, 'content_id', id);
      const content = db.prepare('SELECT * FROM content WHERE id = ?').get(id);   // may have gone while we waited
      if (content) { for (const d of db.transaction(() => purgeContentRow(content))()) affected.add(d); deleted++; }
      await new Promise((r) => setImmediate(r));
    }
  } catch (e) {
    console.error(`[content] batch delete stopped after ${deleted} of ${rows.length}: ${e && e.message}`);
    pushContentUpdates(req, affected);
    return res.status(500).json({ error: `Deleted ${deleted} of ${rows.length} items, then stopped on an error. Reload and try the rest again.`, deleted });
  }
  pushContentUpdates(req, affected);
  res.json({ success: true, deleted, affectedDevices: [...affected] });
});

// #213: batch move. Reassigns folder_id for many items at once. Folder is organizational only
// (not in the published snapshot), so no device push is needed. Same atomic validate-all-first.
router.post('/batch/move', (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids : null;
  const folderId = req.body.folder_id || null;
  if (!ids || ids.length === 0) return res.status(400).json({ error: 'ids must be a non-empty array' });
  if (ids.length > 500) return res.status(400).json({ error: 'Too many items (max 500 per batch)' });

  const rows = [];
  for (const id of ids) {
    if (typeof id !== 'string' || !UUID_RE.test(id)) return res.status(400).json({ error: `Invalid content ID: ${id}` });
    const content = db.prepare('SELECT * FROM content WHERE id = ?').get(id);
    if (!content || !contentVisible(req, content)) return res.status(404).json({ error: `Content not found: ${id}` });
    if (!contentWritable(req, content)) return res.status(403).json({ error: `Access denied for content: ${id}` });
    rows.push(content);
  }
  // Target folder (if any) must exist and share the workspace of every moved item.
  if (folderId) {
    const target = db.prepare('SELECT workspace_id FROM content_folders WHERE id = ?').get(folderId);
    // Another tenant's folder answers like one that does not exist.
    if (!target || (target.workspace_id && !workspaceReachable(req, target.workspace_id))) return res.status(400).json({ error: 'Invalid folder_id' });
    for (const content of rows) {
      if (target.workspace_id !== content.workspace_id) {
        return res.status(403).json({ error: 'Cannot move content to a folder in another workspace' });
      }
    }
  }
  // #1192: a scoped person moves only into one of their folders, never to the root or elsewhere.
  for (const content of rows) {
    const scope = content.workspace_id && rscope.scopeFor(db, req, content.workspace_id);
    if (scope && !(folderId && scope.folders.has(String(folderId)))) return res.status(403).json(rscope.folderRequiredBody());
  }
  if (scopedSmartChangeRefused(req, rows.map((c) => ({ row: c, live: { folder_id: folderId } })))) {
    return res.status(403).json(rscope.smartPlaylistBody());
  }

  db.transaction(() => {
    const stmt = db.prepare('UPDATE content SET folder_id = ? WHERE id = ?');
    for (const content of rows) stmt.run(folderId, content.id);
  })();
  res.json({ success: true, moved: rows.length, folder_id: folderId });
});

/*
 * QA pass 9: tags a smart playlist chooses by. Renaming 'open-day' to 'open-day-2027' used to mean
 * adding the new tag and removing the old one, which emptied the smart playlist at once (its screen
 * fell to "Waiting for content") and nothing said a playlist used the tag.
 *
 * smartPlaylistsUsingTags: the workspace's smart playlists with a tag rule naming one of `tags`, in
 * the rules being edited or the released ones.
 */
/*
 * #1192: an edit of an item's details (PUT /:id, batch tags, batch move) by a scoped person is refused
 * (403 scope_smart_playlist) when it would put the item into, or take it out of, a smart playlist of
 * the item's workspace that is not granted to them, now or later (expiry and activation count), in
 * the live row or in the row as its pending draft would make it (lib/smart-playlist.js
 * ungrantedContentChange judges both). New content and deletion have their own checks below
 * (scopedCreateRefused, scopedDeleteRefused); docs/scoped-roles.md.
 * `changes` is [{ row, live: fields written now, draft: fields written to the draft }].
 */
function scopedSmartChangeRefused(req, changes) {
  const sp = require('../lib/smart-playlist');
  const byWs = new Map();
  for (const ch of changes) {
    const ws = ch.row && ch.row.workspace_id;
    if (!ws) continue;
    if (!byWs.has(ws)) byWs.set(ws, []);
    byWs.get(ws).push(ch);
  }
  for (const [ws, list] of byWs) {
    if (sp.ungrantedContentChange(db, rscope.scopeFor(db, req, ws), list)) return true;
  }
  return false;
}

/*
 * #1192: new content a scoped person adds (upload, resumable finalize, remote, YouTube, live stream,
 * hold) is refused (403 scope_smart_playlist) when a smart playlist they cannot reach would pick it up.
 * Checked before anything is kept. `rows` are the new rows' fields (filename, mime_type, folder_id...).
 */
function scopedCreateRefused(req, workspaceId, rows) {
  const scope = workspaceId && rscope.scopeFor(db, req, workspaceId);
  if (!scope) return false;
  const base = { workspace_id: workspaceId, tags: '[]', meta: '{}', taken_at: '', is_active: 1, expires_at: null, bundle_entry: null };
  return require('../lib/smart-playlist').ungrantedContentChange(db, scope, rows.map((r) => ({ row: null, live: { ...base, ...r } })));
}
function uploadRowOf(file, folderId) {
  let mime = null;
  try { mime = sniffMime(readUploadHead(file.path)); } catch (_) { mime = null; }
  const bundle = mime === 'application/zip';
  return { filename: safeFilename(file.originalname), mime_type: bundle ? htmlBundle.BUNDLE_MIME : mime, bundle_entry: bundle ? 'index.html' : null, folder_id: folderId || null };
}

/*
 * #1192: a scoped person may not delete content that a playlist they cannot reach plays: an item of
 * it, its published version (which holds what nested and smart playlists put there), or its smart
 * rules. 409 scope_content_in_use, naming no playlist. Content used only by granted playlists goes.
 */
function scopedDeleteRefused(req, rows) {
  const byWs = new Map();
  for (const c of rows) {
    if (!c.workspace_id) continue;
    if (!byWs.has(c.workspace_id)) byWs.set(c.workspace_id, []);
    byWs.get(c.workspace_id).push(c);
  }
  for (const [ws, list] of byWs) {
    if (rscope.contentUsedOutside(db, rscope.scopeFor(db, req, ws), list)) return true;
  }
  return false;
}
function contentInUseBody() {
  return { error: 'A playlist outside the folders and playlists you can reach uses this. Ask a workspace admin to delete it.', code: 'scope_content_in_use' };
}

// #1192: the playlists of a list a scoped person may see named (their own); everyone else sees all.
// A scoped person's tag removal never reaches a smart playlist outside their scope (it is refused by
// scopedSmartChangeRefused first), so this leaves out nothing that their change affected.
function visiblePlaylists(req, list) {
  const scope = rscope.scopeFor(db, req, req.workspaceId);
  return scope ? list.filter((p) => scope.playlists.has(p.id)) : list;
}

function smartPlaylistsUsingTags(workspaceId, tags) {
  const want = new Set(tags);
  const out = [];
  if (!workspaceId || !want.size) return out;
  const rows = db.prepare('SELECT id, name, smart_rules, published_smart_rules FROM playlists WHERE workspace_id = ? AND (smart_rules IS NOT NULL OR published_smart_rules IS NOT NULL) ORDER BY name COLLATE NOCASE').all(workspaceId);
  for (const r of rows) {
    const used = new Set();
    for (const raw of [r.smart_rules, r.published_smart_rules]) {
      let rules = null;
      try { rules = raw ? JSON.parse(raw) : null; } catch (_) { rules = null; }
      for (const rule of (rules && Array.isArray(rules.rules) ? rules.rules : [])) {
        if (rule && rule.field === 'tag' && want.has(String(rule.value || '').toLowerCase())) used.add(String(rule.value).toLowerCase());
      }
    }
    if (used.size) out.push({ id: r.id, name: r.name, tags: [...used].sort() });
  }
  return out;
}

// Which smart playlists choose by these tags (?tag=a&tag=b), so the library can warn before a removal.
// ⚠️ Before GET /:id/usage, which would read 'tags' as a content id.
router.get('/tags/usage', (req, res) => {
  if (!req.workspaceId) return res.json({ smart_playlists: [] });
  const raw = req.query.tag === undefined ? [] : [].concat(req.query.tag).slice(0, 50);
  const tags = normalizeTags(raw.map(String));
  if (tags === false) return res.status(400).json({ error: 'tag must be one or more labels' });
  res.json({ smart_playlists: visiblePlaylists(req, smartPlaylistsUsingTags(req.workspaceId, tags)) });
});

/*
 * Rename a tag across the workspace's content AND its smart playlists' tag rules, in one
 * transaction, so a smart playlist follows the new name and never empties on the way. The rules
 * being edited and the released ones are rewritten alike: what the playlist plays does not change
 * (the same items carry the new name), so no review or republish is due. A merge (renaming onto a
 * tag some items already have) just drops the duplicate.
 */
router.post('/tags/rename', (req, res) => {
  if (!req.workspaceId) return res.status(400).json({ error: 'No workspace selected' });
  const from = normalizeTags(typeof req.body.from === 'string' ? [req.body.from] : []);
  const to = normalizeTags(typeof req.body.to === 'string' ? [req.body.to] : []);
  if (!from || !from.length || !to || !to.length) return res.status(400).json({ error: 'from and to must each be a tag label' });
  const [a, b] = [from[0], to[0]];
  if (a === b) return res.status(400).json({ error: 'The new name is the same as the old one' });
  // #1192: a rename changes every item with the tag and the smart rules of the whole workspace.
  if (rscope.isScoped(db, req, req.workspaceId)) return res.status(403).json(rscope.refusedBody());
  const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(req.workspaceId);
  const ctx = ws && resourceAccess(req, ws);
  if (!ctx) return res.status(404).json({ error: 'Workspace not found' });
  if (!ctx.actingAs && ctx.workspaceRole === 'workspace_viewer') return res.status(403).json({ error: 'Read-only access' });

  const like = '%"' + a.replace(/[\\%_]/g, (m) => '\\' + m) + '"%';
  const rows = db.prepare("SELECT * FROM content WHERE workspace_id = ? AND tags LIKE ? ESCAPE '\\'").all(req.workspaceId, like)
    .filter((c) => parseTags(c.tags).includes(a));
  const locked = rows.filter((c) => !contentWritable(req, c));
  if (locked.length) return res.status(403).json({ error: `You cannot change ${locked[0].filename}, which has this tag`, code: 'TAG_RENAME_DENIED' });
  const playlists = smartPlaylistsUsingTags(req.workspaceId, [a]);
  const pls = require('./playlists');
  for (const p of playlists) {
    if (typeof pls.adminLockedFor === 'function' && pls.adminLockedFor(req, p.id)) {
      return res.status(403).json({ error: `Only an administrator can change the smart playlist ${p.name}, which uses this tag`, code: 'PLAYLIST_ADMIN_LOCKED' });
    }
  }
  const renameRules = (raw) => {
    if (!raw) return raw;
    let obj;
    try { obj = JSON.parse(raw); } catch (_) { return raw; }
    if (!obj || !Array.isArray(obj.rules)) return raw;
    let changed = false;
    for (const rule of obj.rules) {
      if (rule && rule.field === 'tag' && String(rule.value || '').toLowerCase() === a) { rule.value = b; changed = true; }
    }
    return changed ? JSON.stringify(obj) : raw;
  };
  db.transaction(() => {
    const upd = db.prepare('UPDATE content SET tags = ? WHERE id = ?');
    for (const c of rows) {
      const next = [];
      for (const tg of parseTags(c.tags)) { const v = tg === a ? b : tg; if (!next.includes(v)) next.push(v); }
      upd.run(JSON.stringify(next), c.id);
    }
    const updPl = db.prepare('UPDATE playlists SET smart_rules = ?, published_smart_rules = ? WHERE id = ?');
    for (const p of playlists) {
      const r = db.prepare('SELECT smart_rules, published_smart_rules FROM playlists WHERE id = ?').get(p.id);
      updPl.run(renameRules(r.smart_rules), renameRules(r.published_smart_rules), p.id);
    }
  })();
  const actor = require('../lib/releases').actorOf(req);
  for (const c of rows) {
    try { revisionsLib.recordCurrent(db, 'content', c.id, { actor, summary: `Renamed tag ${a} to ${b}` }); } catch (_) { /* history is best-effort */ }
  }
  res.json({ success: true, from: a, to: b, updated: rows.length, smart_playlists: playlists.map((p) => ({ id: p.id, name: p.name })) });
});

// Where one item is used: the playlists by name, and counts of every other kind of reference
// (lib/content-library.js). Read access, like the item itself.
router.get('/:id/usage', (req, res) => {
  const content = checkContentRead(req, res);
  if (!content) return;
  const usage = libraryLib.usageDetail(db, content);
  // #1192: a scoped person sees the names of their own playlists only; the counts stay whole.
  const scope = content.workspace_id && rscope.scopeFor(db, req, content.workspace_id);
  if (scope) {
    const hidden = usage.playlists.filter((p) => !scope.playlists.has(p.id)).length;
    usage.playlists = usage.playlists.filter((p) => scope.playlists.has(p.id));
    usage.elsewhere = { ...usage.elsewhere, other_playlists: hidden };
  }
  res.json(usage);
});

// Batch tag: add and/or remove labels on many items. Tags are live metadata (never a draft) and
// smart playlists match on them, so the router-level hook above republishes what changed. Same
// atomic validate-all-first rule as batch delete and move.
router.post('/batch/tags', (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids : null;
  if (!ids || ids.length === 0) return res.status(400).json({ error: 'ids must be a non-empty array' });
  if (ids.length > 500) return res.status(400).json({ error: 'Too many items (max 500 per batch)' });
  const add = req.body.add === undefined ? [] : normalizeTags(req.body.add);
  const remove = req.body.remove === undefined ? [] : normalizeTags(req.body.remove);
  if (add === false || remove === false) return res.status(400).json({ error: 'tags must be an array of labels, or a comma-separated string' });
  if (!add.length && !remove.length) return res.status(400).json({ error: 'Nothing to add or remove' });

  const rows = [];
  for (const id of ids) {
    if (typeof id !== 'string' || !UUID_RE.test(id)) return res.status(400).json({ error: `Invalid content ID: ${id}` });
    const content = db.prepare('SELECT * FROM content WHERE id = ?').get(id);
    if (!content || !contentVisible(req, content)) return res.status(404).json({ error: `Content not found: ${id}` });
    if (!contentWritable(req, content)) return res.status(403).json({ error: `Access denied for content: ${id}` });
    rows.push(content);
  }
  // Every row must still fit the per-item limits normalizeTags enforces (count and length).
  const next = new Map();
  for (const content of rows) {
    const merged = parseTags(content.tags).filter((tg) => !remove.includes(tg));
    for (const tg of add) if (!merged.includes(tg)) merged.push(tg);
    const n = normalizeTags(merged);
    if (n === false || n.length !== merged.length) return res.status(400).json({ error: `Too many tags on ${content.filename}` });
    next.set(content.id, n);
  }
  if (scopedSmartChangeRefused(req, rows.map((c) => ({ row: c, live: { tags: JSON.stringify(next.get(c.id)) } })))) {
    return res.status(403).json(rscope.smartPlaylistBody());
  }
  const actor = require('../lib/releases').actorOf(req);
  db.transaction(() => {
    const stmt = db.prepare('UPDATE content SET tags = ? WHERE id = ?');
    for (const [id, tags] of next) stmt.run(JSON.stringify(tags), id);
  })();
  for (const id of next.keys()) {
    try { revisionsLib.recordCurrent(db, 'content', id, { actor, summary: 'Updated tags' }); } catch (_) { /* history is best-effort */ }
  }
  // QA pass 9: say which smart playlists choose by a removed tag (the library asks before, this is
  // for every other caller of the API).
  const smart = remove.length ? visiblePlaylists(req, smartPlaylistsUsingTags(req.workspaceId, remove)).map((p) => ({ id: p.id, name: p.name, tags: p.tags })) : [];
  res.json({ success: true, updated: rows.length, ...(smart.length ? { smart_playlists_using_removed: smart } : {}) });
});

// Get content metadata
/*
 * 3.0 TV-safe video (lib/video-variants.js): whether this video is tall, whether it is marked
 * pre-rotated, which copies the workspace's TVs need and how each is coming along. Read access.
 */
router.get('/:id/tv-copies', (req, res) => {
  const content = checkContentRead(req, res);
  if (!content) return;
  const vv = require('../lib/video-variants');
  res.json({ ...vv.describe(content), enabled: vv.getSettings().enabled });
});

// Status of the optional high-resolution still variant; reading it does not queue an encode.
router.get('/:id/image-as-video-status', (req, res) => {
  const content = checkContentRead(req, res);
  if (!content) return;
  res.json(require('../lib/image-as-video-variants').describe(content));
});

// Try a failed image-as-video conversion again. Write access: it spends server CPU.
router.post('/:id/image-as-video/retry', (req, res) => {
  const content = checkContentWrite(req, res);
  if (!content) return;
  const iav = require('../lib/image-as-video-variants');
  const requeued = iav.retry(content.id);
  res.json({ requeued, ...iav.describe(content) });
});

// Try the failed (or allowance-refused) copies again. Write access: it spends server CPU.
router.post('/:id/tv-copies/retry', (req, res) => {
  const content = checkContentWrite(req, res);
  if (!content) return;
  const vv = require('../lib/video-variants');
  const requeued = vv.retry(content.id);
  res.json({ requeued, ...vv.describe(content) });
});

router.get('/:id', (req, res) => {
  const content = checkContentRead(req, res);
  if (!content) return;
  content.tags = parseTags(content.tags);
  content.meta = parseMeta(content.meta);
  res.json(content);
});

// Update content metadata
router.put('/:id', (req, res) => {
  const content = checkContentWrite(req, res);
  if (!content) return;

  const { filename, mime_type, folder, folder_id, expires_at, unstable_connection,
          captions_enabled, captions_lang, subtitle_url, subtitle_lang, tags, meta, video_prerotated,
          tls_self_signed, fisheye, audio_guide_enabled } = req.body;
  let { remote_url } = req.body;
  // A camera URL comes back to the dashboard with its password and share token masked (middleware/
  // mask-stream-credentials.js). Sent back with the mask in place, it means "keep the saved one",
  // compared against the draft's URL when there is one, since that is what the editor was shown.
  if (typeof remote_url === 'string' && remote_url.includes(CREDENTIAL_MASK)) {
    let stored = content.remote_url;
    try { const d = content.draft_json ? JSON.parse(content.draft_json) : null; if (d && typeof d.remote_url === 'string') stored = d.remote_url; } catch (_) { /* live row */ }
    const r = restoreMaskedSecrets(remote_url, stored);
    if (r.error) return res.status(r.error.status).json({ error: r.error.error });
    remote_url = r.url;
  }
  const updates = [];
  const values = [];
  /*
   * Under approval, the fields that change WHAT PLAYS (the URL a remote item points at, its type,
   * captions, subtitles, the quality ceiling) are not "details": a new remote_url is new content
   * on every screen that shows the item. Those land in the draft beside the live row and go
   * through review like replaced bytes do. Name, folder and expiry stay live: they organise and
   * schedule the item without changing what it shows.
   */
  const policy = require('../lib/release-policy');
  const revisionsLib = require('../lib/revisions');
  const approvalOn = !!(content.workspace_id && policy.approvalRequired(db, content.workspace_id));
  const draftPatch = {};
  const set = (col, val) => {
    if (approvalOn && revisionsLib.CONTENT_PLAYBACK_FIELDS.includes(col)) draftPatch[col] = val;
    else { updates.push(`${col} = ?`); values.push(val); }
  };
  if (filename !== undefined && !String(filename == null ? '' : filename).trim()) return res.status(400).json({ error: 'A name is required' });
  if (filename !== undefined) { updates.push('filename = ?'); values.push(safeFilename(filename)); }
  if (tags !== undefined) {
    const n = normalizeTags(tags);
    if (n === false) return res.status(400).json({ error: 'tags must be an array of labels, or a comma-separated string' });
    updates.push('tags = ?'); values.push(JSON.stringify(n));
  }
  if (meta !== undefined) {
    const n = normalizeMeta(meta);
    if (n === false) return res.status(400).json({ error: 'meta must be an object of key=value pairs' });
    updates.push('meta = ?'); values.push(JSON.stringify(n));
  }
  /*
   * A live stream is a different KIND of item, the same way an HTML bundle is (see the
   * replace-boundary note below): mime_type is what every player switches on, and its URL
   * is validated by a different gate (player-opened, LAN allowed) than a server-fetched
   * remote. So turning a youtube/web/video row INTO a live stream, or a live stream into
   * anything else, is refused here — delete it and add the right kind instead. Switching a
   * live item BETWEEN transports (video/hls <-> video/rtsp <-> video/hdmi-in) is allowed: it is still live.
   */
  const targetMime = mime_type !== undefined ? mime_type : content.mime_type;
  // A hold has no bytes and no URL, so nothing can be swapped into or out of one.
  {
    const { HOLD_MIME } = require('../lib/hold-item');
    if ((content.mime_type === HOLD_MIME) !== (targetMime === HOLD_MIME)
        || (content.mime_type === HOLD_MIME && remote_url !== undefined && !/^hold:\/\/(blank|freeze)$/.test(String(remote_url || '')))) {
      return res.status(400).json({ error: 'A hold cannot be turned into other content, or other content into a hold. Add a new item instead.' });
    }
  }
  const wasLive = LIVE_MIMES.indexOf(content.mime_type) !== -1;
  const targetIsLive = LIVE_MIMES.indexOf(targetMime) !== -1;
  if (wasLive !== targetIsLive) {
    return res.status(400).json({
      error: wasLive
        ? 'This item is a live stream — replace its URL, or delete it and add the new content.'
        : 'A live stream cannot replace this item. Add it as a new live stream instead.',
    });
  }
  if (mime_type !== undefined) set('mime_type', mime_type);
  if (remote_url !== undefined) {
    if (remote_url) {
      // A live URL is opened by the player on its LAN, never fetched by the server, so it
      // uses the player-opened gate for its transport (private hosts / rtsp creds allowed);
      // everything else stays on the SSRF gate.
      if (targetMime === require('../lib/hold-item').HOLD_MIME) {
        // Shape already checked above: hold://blank or hold://freeze — nothing to fetch or gate.
      } else if (targetIsLive) {
        const urlErr = targetMime === RTSP_MIME ? validateRtspUrl(remote_url)
          : targetMime === HDMI_IN_MIME ? validateHdmiInUrl(remote_url)
          : validatePlayerOpenedUrl(remote_url);
        if (urlErr) return res.status(urlErr.status).json({ error: urlErr.error });
        if (targetMime === LIVE_MIME && !looksLikeHlsUrl(remote_url)) {
          return res.status(400).json({ error: 'That does not look like an HLS stream. The URL should point at an .m3u8 playlist.' });
        }
        if (targetMime === RTSP_MIME && !looksLikeRtspUrl(remote_url)) {
          return res.status(400).json({ error: 'A camera stream URL must use rtsp:// or rtsps://.' });
        }
      } else {
        const urlErr = validateRemoteUrl(remote_url);
        if (urlErr) return res.status(urlErr.status).json({ error: urlErr.error });
      }
    }
    set('remote_url', remote_url || null);
  }
  if (folder !== undefined) { updates.push('folder = ?'); values.push(folder || null); }
  if (folder_id !== undefined) {
    // Phase 2.2c: target folder must live in the same workspace as the
    // content row being modified. Strict same-workspace check - no
    // platform_admin override, because cross-workspace folder references
    // break the isolation model. To move content across workspaces, switch
    // workspace first.
    if (folder_id) {
      const target = db.prepare('SELECT workspace_id FROM content_folders WHERE id = ?').get(folder_id);
      // Another tenant's folder answers like one that does not exist.
      if (!target || (target.workspace_id && !workspaceReachable(req, target.workspace_id))) return res.status(400).json({ error: 'Invalid folder_id' });
      if (target.workspace_id !== content.workspace_id) {
        return res.status(403).json({ error: 'Cannot move content to a folder in another workspace' });
      }
    }
    // #1192: a scoped person keeps content inside their folders.
    const scope = content.workspace_id && rscope.scopeFor(db, req, content.workspace_id);
    if (scope && !(folder_id && scope.folders.has(String(folder_id)))) return res.status(403).json(rscope.folderRequiredBody());
    updates.push('folder_id = ?');
    values.push(folder_id || null);
  }
  // #157: set/clear expiry (epoch seconds, or null = never). Whenever expiry changes we
  // reset is_active=1 — the expiry sweep's once-only marker. That means: clearing/extending
  // to a future time reactivates the item immediately; setting a PAST time leaves it "active"
  // for the sweep to flip to 0 AND republish the playlists that carried it (the immediate-
  // expiry path). Publish-time filtering already excludes past-expiry items regardless.
  if (expires_at !== undefined) {
    let val = null;
    if (expires_at !== null && expires_at !== '') {
      val = Number(expires_at);
      if (!Number.isFinite(val) || val <= 0) {
        return res.status(400).json({ error: 'expires_at must be epoch seconds (positive integer) or null' });
      }
      val = Math.floor(val);
    }
    updates.push('expires_at = ?'); values.push(val);
    updates.push('is_active = 1');
  }
  // #217: force a lower YouTube quality ceiling for weak/unstable WiFi. Stored 0/1;
  // accepts booleans or 0/1 from the client and coerces to an integer.
  if (unstable_connection !== undefined) set('unstable_connection', unstable_connection ? 1 : 0);
  // An rtsps camera with a self-signed certificate: the player skips the certificate check for
  // this item only (still encrypted). Meaningless for anything else, so stored only on video/rtsp.
  if (tls_self_signed !== undefined) {
    if (targetMime !== RTSP_MIME) return res.status(400).json({ error: 'tls_self_signed applies to camera (rtsp/rtsps) streams only' });
    set('tls_self_signed', tls_self_signed ? 1 : 0);
  }
  // A fisheye (360°) camera shown as a normal view (lib/fisheye.js). Live streams only: the players
  // dewarp a camera they open themselves. null / false turns it off; an object is normalized (every
  // field present and in range) before it is stored.
  if (fisheye !== undefined) {
    if (fisheye !== null && fisheye !== false && !LIVE_MIMES.includes(targetMime)) {
      return res.status(400).json({ error: 'fisheye applies to camera and live streams only' });
    }
    const f = require('../lib/fisheye').normalize(fisheye);
    if (fisheye && !f) return res.status(400).json({ error: 'fisheye must be an object of settings, or null' });
    set('fisheye', f ? JSON.stringify(f) : null);
  }
  // #216: caption/subtitle metadata. The subtitle FILE is uploaded via POST /:id/subtitle;
  // these fields toggle YouTube captions, set languages, or clear a subtitle (subtitle_url=null).
  if (captions_enabled !== undefined) set('captions_enabled', captions_enabled ? 1 : 0);
  // Visitor audio sync: per-video opt-in for the guide + its on-screen QR (lib/content-audio-tracks).
  if (audio_guide_enabled !== undefined) set('audio_guide_enabled', audio_guide_enabled ? 1 : 0);
  if (captions_lang !== undefined) set('captions_lang', captions_lang ? String(captions_lang).slice(0, 10) : null);
  if (subtitle_url !== undefined) {
    // Only clearing (null or '') is accepted here: a real subtitle_url is set by the upload
    // endpoint, which names a file it just wrote.
    // ⚠️ Never store a caller-chosen name. subtitle_url is a filename in the shared contentDir and
    // the delete paths unlink it, so a forged one pointed at another tenant's media (lib/content-files).
    // A client that echoes the whole row back (the stored value, unchanged) is a no-op, not an error.
    if (subtitle_url === null || subtitle_url === '') set('subtitle_url', null);
    else if (subtitle_url !== content.subtitle_url) {
      return res.status(400).json({ error: 'subtitle_url can only be cleared here (null); upload a subtitle with POST /:id/subtitle' });
    }
  }
  if (subtitle_lang !== undefined) set('subtitle_lang', subtitle_lang ? String(subtitle_lang).slice(0, 10) : null);
  /*
   * 3.0 TV-safe video: "this file is already turned for portrait screens". Applied LIVE, not via the
   * approval draft: it changes no pixel of the file, only whether a portrait screen turns it again,
   * and the operator sets it precisely because a screen shows it sideways right now.
   */
  let prerotatedChanged = false;
  if (video_prerotated !== undefined) {
    const v = video_prerotated ? 1 : 0;
    if (v !== Number(content.video_prerotated || 0)) { updates.push('video_prerotated = ?'); values.push(v); prerotatedChanged = true; }
  }

  /*
   * #1192: compared against the smart playlists the person cannot reach, in both views of the item:
   * the live row with the fields written now, and, where a draft is pending or this edit writes one
   * (a playback field under review, published later by an admin), the row as that draft would make it
   * with the same fields (lib/smart-playlist.js ungrantedContentChange). lib/releases.js
   * releaseContentDraft publishes only drafts that passed this, so it does not judge them again.
   */
  if (updates.length > 0 || Object.keys(draftPatch).length) {
    const live = {};
    let vi = 0;
    for (const u of updates) {
      const [col, rhs] = u.split(' = ').map((x) => x.trim());
      if (rhs === '?') live[col] = values[vi++];
      else if (/^-?\d+$/.test(rhs)) live[col] = Number(rhs);   // a literal, e.g. is_active = 1
      else live[col] = undefined;
    }
    if (scopedSmartChangeRefused(req, [{ row: content, live, draft: draftPatch }])) return res.status(403).json(rscope.smartPlaylistBody());
  }
  if (updates.length > 0) {
    values.push(req.params.id);
    db.prepare(`UPDATE content SET ${updates.join(', ')} WHERE id = ?`).run(...values);
  }

  const actor = require('../lib/releases').actorOf(req);
  if (Object.keys(draftPatch).length) {
    const existing = revisionsLib.parseJson(content.draft_json, null) || {};
    db.prepare('UPDATE content SET draft_json = ? WHERE id = ?').run(JSON.stringify({ ...existing, ...draftPatch }), req.params.id);
    revisionsLib.recordCurrent(db, 'content', req.params.id, { actor, summary: 'Updated details (draft)' });
    return res.json({ ...db.prepare('SELECT * FROM content WHERE id = ?').get(req.params.id), draft: true, pending_review: true });
  }
  revisionsLib.recordCurrent(db, 'content', req.params.id, { actor, summary: 'Updated details' });
  if (prerotatedChanged || fisheye !== undefined) {
    // Screens showing it pick the change up now: the flag and a fisheye camera's view are read at
    // send time (ws/deviceSocket.js refreshContentRevs).
    try { pushContentUpdates(req, require('../lib/devices-playing').devicesPlayingContent(req.params.id)); } catch (_) { /* next payload */ }
  }
  res.json(db.prepare('SELECT * FROM content WHERE id = ?').get(req.params.id));
});

// Replace content file
/*
 * ⚠️ AUTHORISED BEFORE MULTER, so a caller who will be refused (a viewer, a made-up id) never puts
 * bytes on disk. This route used to authorise AFTER upload.single had written the whole file, then
 * return without removing it — an orphan `.part` per refused request that nothing ever sweeps.
 */
// The subtitle and audio-track uploads use the same preflight, for the same reason.
function replacePreflight(req, res, next) {
  if (!checkContentWrite(req, res)) return;
  next();
}
router.put('/:id/replace', replacePreflight, upload.single('file'), async (req, res) => {
  // Re-read after the upload: the row may have changed (or gone) while the bytes were arriving.
  const content = checkContentWrite(req, res);
  if (!content) { discardUploads(req); return; }
  // QA pass 9 (verify9-1): the token may have been revoked (or its creator removed) while the bytes
  // were arriving. Refused like every other upload route; the old bytes stay live.
  if (apiTok.tokenRevokedSince(req)) { discardUploads(req); return res.status(401).json(apiTok.TOKEN_REVOKED_BODY); }
  if (!req.file) return res.status(400).json({ error: 'No file provided' });

  /*
   * The allowance is charged the size DIFFERENCE (QA verify-g1). A replace stored any size, so an
   * account could go past its limit one replace at a time while a fresh upload of the same file
   * was refused. Charged to whoever's total the row counts in (the item's owner, or its
   * organization when limits are per organization). No check before multer: an account already
   * over its limit may still replace a file with a smaller one, which frees space.
   */
  const growth = (Number(req.file.size) || 0) - (Number(content.file_size) || 0);
  if (growth > 0) {
    const over = subscriptionLimits.batchStorageRefusal(content.user_id || req.user.id, content.workspace_id, [{ size: growth }]);
    if (over) {
      discardUploads(req);
      return res.status(403).json({
        ...over,
        error: over.error.replace('Nothing in this upload was added.', 'The file was not replaced.'),
      });
    }
  }

  const { replaceContentBytes } = require('../lib/content-replace');
  const out = await replaceContentBytes({ content, file: req.file, actor: require('../lib/releases').actorOf(req), writer: req, reqOrIo: req });
  res.status(out.status).json(out.body);
});

// #216: upload a WebVTT subtitle track for an uploaded video. Stores the .vtt in the
// content dir (served at /uploads/content/<file>) and records its filename + language on
// the content row. Replaces any existing subtitle (old file removed).
router.post('/:id/subtitle', replacePreflight, upload.subtitleUpload.single('subtitle'), async (req, res) => {
  const content = checkContentWrite(req, res);
  if (!content) {
    // checkContentWrite already sent the response; clean up the orphaned upload.
    discardUploads(req);
    return;
  }
  // QA pass 9 (verify9-1): same re-check as the replace route above.
  if (apiTok.tokenRevokedSince(req)) { discardUploads(req); return res.status(401).json(apiTok.TOKEN_REVOKED_BODY); }
  if (!req.file) return res.status(400).json({ error: 'No subtitle file provided' });

  // Remove the previous subtitle file if there was one, unless it is shared (see purgeContentRow).
  unlinkIfUnreferenced(content.subtitle_url, content.id, 'subtitle_url');
  const lang = req.body.subtitle_lang ? String(req.body.subtitle_lang).slice(0, 10) : (content.subtitle_lang || null);
  const staleSubs = db.prepare("SELECT * FROM content_locations WHERE content_id = ? AND kind = 'subtitle'").all(content.id);
  db.transaction(() => {
    db.prepare("DELETE FROM content_locations WHERE content_id = ? AND kind = 'subtitle'").run(content.id);
    db.prepare('UPDATE content SET subtitle_url = ?, subtitle_lang = ? WHERE id = ?')
      .run(req.file.filename, lang, req.params.id);
  })();
  storageLocations.queueRelease(staleSubs);
  // The new .vtt is a local file; it follows the asset to the workspace's storage (lib/storage).
  storageLocations.settleSoon(content.id, { kinds: ['subtitle'] });
  res.json(db.prepare('SELECT * FROM content WHERE id = ?').get(req.params.id));
});

/*
 * Visitor audio sync: per-content multilingual narration tracks. A video can carry one audio track
 * per language, each with an optional WebVTT caption; a visitor's phone plays the chosen language in
 * sync with the display. Extends the single-subtitle route above to a list (lib/content-audio-tracks).
 */
function trackView(t) {
  return {
    lang: t.lang, label: t.label, is_default: t.is_default, sort_order: t.sort_order,
    audio_url: audioTracks.urlFor(t.audio_key), caption_url: audioTracks.urlFor(t.caption_key),
    has_caption: !!t.caption_key,
  };
}

router.get('/:id/audio-tracks', (req, res) => {
  const content = checkContentRead(req, res);
  if (!content) return;
  res.json(audioTracks.listTracks(content.id).map(trackView));
});

// Add or replace the track for one language. Multipart: `audio` (required to create), optional
// `caption` (.vtt), plus `lang` (required), `label`, `is_default`.
router.post('/:id/audio-tracks', replacePreflight, upload.audioTrackUpload.fields([
  { name: 'audio', maxCount: 1 }, { name: 'caption', maxCount: 1 },
]), (req, res) => {
  const content = checkContentWrite(req, res);
  if (!content) { discardUploads(req); return; }
  // QA pass 9 (verify9-1): same re-check as the replace route above.
  if (apiTok.tokenRevokedSince(req)) { discardUploads(req); return res.status(401).json(apiTok.TOKEN_REVOKED_BODY); }
  // A repeated form field arrives as a list: refused like PUT does (QA verify6-3), not stored as "x,y".
  const badText = require('../lib/api-errors').notTextField(req.body, ['lang', 'label']);
  if (badText) { discardUploads(req); return res.status(400).json(require('../lib/api-errors').notTextBody(badText)); }
  const lang = req.body.lang ? String(req.body.lang).trim().slice(0, 35) : '';
  if (!lang) { discardUploads(req); return res.status(400).json({ error: 'A language is required' }); }
  const audioFile = req.files && req.files.audio && req.files.audio[0];
  const captionFile = req.files && req.files.caption && req.files.caption[0];
  const existing = audioTracks.listTracks(content.id).find((t) => t.lang === lang);
  if (!audioFile && !existing) {
    discardUploads(req);
    return res.status(400).json({ error: 'An audio file is required for a new language track' });
  }
  audioTracks.upsertTrack(content.id, {
    lang,
    label: req.body.label !== undefined ? String(req.body.label).slice(0, 80) : undefined,
    audioKey: audioFile ? audioFile.filename : undefined,
    captionKey: captionFile ? captionFile.filename : undefined,
    isDefault: req.body.is_default === '1' || req.body.is_default === 'true',
    sortOrder: req.body.sort_order !== undefined ? (parseInt(req.body.sort_order, 10) || 0) : undefined,
  });
  res.json({ ok: true, tracks: audioTracks.listTracks(content.id).map(trackView) });
});

// Metadata-only update (label / default / order) without re-uploading files.
router.put('/:id/audio-tracks/:lang', (req, res) => {
  const content = checkContentWrite(req, res);
  if (!content) return;
  const lang = String(req.params.lang).slice(0, 35);
  const existing = audioTracks.listTracks(content.id).find((t) => t.lang === lang);
  if (!existing) return res.status(404).json({ error: 'No track for that language' });
  if (require('../lib/api-errors').notTextField(req.body, ['label'])) return res.status(400).json({ error: 'label must be text', field: 'label' });
  audioTracks.upsertTrack(content.id, {
    lang,
    label: req.body.label !== undefined ? String(req.body.label).slice(0, 80) : undefined,
    isDefault: req.body.is_default === true || req.body.is_default === 1 || req.body.is_default === '1',
    sortOrder: req.body.sort_order !== undefined ? (parseInt(req.body.sort_order, 10) || 0) : undefined,
  });
  res.json({ ok: true, tracks: audioTracks.listTracks(content.id).map(trackView) });
});

router.delete('/:id/audio-tracks/:lang', (req, res) => {
  const content = checkContentWrite(req, res);
  if (!content) return;
  const removed = audioTracks.removeTrack(content.id, String(req.params.lang).slice(0, 35));
  res.json({ ok: removed });
});

/*
 * Every stored copy of this item, its state, and which one a read would use right now — the
 * "anything available" view (lib/storage/locations.describe). Org admin only: it names buckets and
 * keys. No credentials, no presigned URLs.
 */
router.get('/:id/locations', (req, res) => {
  const content = checkContentRead(req, res);
  if (!content) return;
  if (!require('../lib/permissions').isOrgAdmin(req)) return res.status(403).json({ error: 'Organization admin required' });
  res.json(storageLocations.describe(content));
});

// Delete content
router.delete('/:id', async (req, res) => {
  let content = checkContentWrite(req, res);
  if (!content) return;
  // Validate UUID format to prevent LIKE wildcard injection in the snapshot scrub.
  if (!UUID_RE.test(req.params.id)) return res.status(400).json({ error: 'Invalid content ID format' });
  const refusal = liveDeleteRefusal(req, content);
  if (refusal) return res.status(403).json({ error: refusal, code: 'review_required' });
  if (scopedDeleteRefused(req, [content])) return res.status(409).json(contentInUseBody());

  // #213: shared teardown (file removal + snapshot scrub + row delete). Returns the affected
  // device ids so we can push a refresh.
  // Deleting the item deletes its history and retained bytes with it, consistent with the file
  // (purgeContentRow, so POST /batch/delete does too). One transaction: the row and its history
  // rows go together or not at all.
  await detachPlays(db, 'content_id', content.id);
  content = db.prepare('SELECT * FROM content WHERE id = ?').get(content.id);
  if (!content) return res.json({ success: true, affectedDevices: [] });   // deleted meanwhile
  const affectedDevices = db.transaction(() => purgeContentRow(content))();
  pushContentUpdates(req, affectedDevices);
  res.json({ success: true, affectedDevices });
});

// For lib/cloud-folders.js, which retires library items whose file left a synced folder.
router.purgeContentRow = purgeContentRow;

module.exports = router;
