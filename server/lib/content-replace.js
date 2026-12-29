'use strict';

/*
 * Replace a content item's BYTES while keeping its id: the one operation that can make a player's
 * cached copy wrong, so the one place the revision bump, version history, approval drafts, storage
 * placement and device pushes all happen together.
 *
 * Shared by PUT /api/content/:id/replace and anything else that refreshes an item from a source it
 * was imported from (lib/canva.js sync). It was inline in the route; a second caller with its own
 * copy is how the old image-only replace got three things wrong (see the comments below).
 *
 * `file` is a multer-shaped object for a file already written under config.contentDir as
 * `<uuid>.part` ({ path, size, originalname }). `reqOrIo` is an Express request or a socket.io
 * server — whichever the caller has — and is used only to push the change to screens.
 * Resolves { status, body }; the caller decides how to answer.
 *
 * `writer` is WHO the new bytes are written for (a request, or a corporate actor from
 * lib/corporate/actor fromUser) and is judged by the corporate media rule before anything else
 * (guard.assertMediaWritable — the check checkContentWrite makes for the manual replace). Every
 * caller acting for a PERSON must pass it: a sync that runs in the background (lib/canva.js) has no
 * request for the guard to find, so without it a store editor's linked design that head office
 * later put in a corporate playlist would be rewritten on every mandated screen from outside
 * ScreenTinker. Omitted = system work, which the guard allows. `actor` stays the revisions actor
 * (the name in version history); it is not a permission.
 */

const path = require('path');
const fs = require('fs');
const config = require('../config');
const { resolveWithin } = require('./safe-path');
const { db } = require('../db/database');
const htmlBundle = require('./html-bundle');
const { finalizeUpload } = require('./upload-sniff');
const { deriveMediaMetadata } = require('./content-ingest');
const { digestFile } = require('./content-digest');
const { unlinkIfUnreferenced } = require('./content-files');
const storageLocations = require('./storage/locations');
const { devicesPlayingContent } = require('./devices-playing');

const reply = (status, body) => ({ status, body });

function pushDevices(reqOrIo, deviceIds) {
  try {
    const io = reqOrIo && reqOrIo.app ? reqOrIo.app.get('io') : reqOrIo;
    if (!io) return;
    const { buildPlaylistPayload } = require('../ws/deviceSocket');
    const commandQueue = require('./command-queue');
    const deviceNs = io.of('/device');
    for (const id of new Set(deviceIds)) {
      commandQueue.queueOrEmitPlaylistUpdate(deviceNs, id, buildPlaylistPayload);
    }
  } catch (e) { /* silent */ }
}

/*
 * `keepHistory: false` (lib/data-sources/images.js only): the old bytes are not retained under
 * .history and no revision is recorded. For a server-managed item refreshed from a feed, where the
 * history would grow outside the storage quota and nobody restores a previous feed picture.
 *
 * `approval: false` (lib/data-sources/images.js only): the new bytes go live even when the
 * workspace requires approval. Approval reviews what a PERSON authored; live data a slide pulls
 * from a source is not authored and is never held for review (release-policy.js says the same of
 * text from a data source). A system draft of a feed picture had no reviewer and stranded the
 * change: the next conditional fetch answered 304 and the screens kept the old picture (#1000).
 */
async function replaceContentBytes({ content, file, actor, writer = null, reqOrIo = null, keepHistory = true, approval = true, scopeUser = null }) {
  if (writer) {
    const guard = require('./corporate/guard');
    try { guard.assertMediaWritable(writer, 'content', content.id); } catch (e) {
      const r = guard.toResponse(e);
      if (!r) throw e;
      // Contained to contentDir like every other touch of the staged file (lib/upload-sniff).
      const staged = resolveWithin(config.contentDir, file.path || '');
      if (staged) { try { fs.unlinkSync(staged); } catch (_) { /* best effort */ } }
      return reply(r.status, r.body);
    }
  }
  const policy = require('./release-policy');
  const revisions = require('./revisions');
  const approvalOn = approval !== false && !!(content.workspace_id && policy.approvalRequired(db, content.workspace_id));

  // Same content-derived naming as the main ingest path (lib/upload-sniff) — the caller
  // does not choose the extension here either. A non-media upload 400s.
  let filepath, mime, abs;
  try { ({ filepath, mime, abs } = finalizeUpload(file)); }
  catch (e) { return reply(e.status || 400, { error: e.message }); }

  /*
   * ⚠️ A REPLACE MAY NOT CROSS THE BUNDLE BOUNDARY, IN EITHER DIRECTION.
   *
   * Replacing a video with an image is deliberately allowed — the item still plays, it just plays
   * something else. A bundle is different in kind: mime_type is what every player switches on, and
   * ws/deviceSocket.js re-stamps it into the live payload at send time, so swapping a JPEG for a
   * bundle changes what every screen must DO with that item, with no republish, no operator
   * confirmation and nothing in any log. A player that cannot render bundles would simply stop.
   */
  const wasBundle = content.mime_type === htmlBundle.BUNDLE_MIME;
  const isBundle = mime === 'application/zip' || mime === htmlBundle.BUNDLE_MIME;
  if (wasBundle !== isBundle) {
    try { fs.unlinkSync(path.join(config.contentDir, filepath)); } catch (e) { /* best effort */ }
    return reply(400, {
      error: wasBundle
        ? 'This item is an HTML bundle — replace it with another bundle, or delete it and add the new file.'
        : 'An HTML bundle cannot replace a media file. Add it as new content instead.',
    });
  }

  /* Re-derived from the NEW archive, for the same reason byte_digest is re-hashed below: the row
   * keeps its id while its contents change, and an entry point carried over from the old bytes
   * names a file the new archive may not contain. */
  let bundleEntry = null;
  if (isBundle) {
    try {
      const info = await htmlBundle.validateBundle(path.join(config.contentDir, filepath));
      bundleEntry = info.entryPoint;
      mime = htmlBundle.BUNDLE_MIME;
    } catch (e) {
      try { fs.unlinkSync(path.join(config.contentDir, filepath)); } catch (e2) { /* best effort */ }
      return reply(e.status || 400, { error: e.message });
    }
  }

  // Re-derive EVERYTHING the bytes decide, through the SAME function the upload path uses.
  // This route used to carry a shorter copy that handled images only, and got three things
  // wrong that an upload gets right:
  //   - a replaced VIDEO lost its duration (the row kept the OLD clip's length, so #237's
  //     "default an item to the clip's own length" then handed out the wrong number), its
  //     dimensions, and its thumbnail;
  //   - a replaced IMAGE was measured with raw sharp metadata instead of imageDisplayDims and
  //     thumbnailed without .rotate(), re-introducing the EXIF-orientation bug (#170) that
  //     ingest fixes — a portrait photo came back landscape with blue bars;
  //   - both left width/height NULL for video, which is what the orientation-aware paths read.
  const { width, height, durationSec, thumbnailPath, takenAt, videoCodec } = await deriveMediaMetadata(abs, filepath, mime);

  /*
   * #1192 scoped roles: new bytes can change the item's type and capture date, which smart rules
   * select by. A person limited to some folders and playlists may not put the item into, or take it
   * out of, a smart playlist they cannot reach that way (lib/smart-playlist.js ungrantedContentChange).
   * The person is the request's (writer.user) or, for a background sync, the one it runs for
   * (scopeUser: lib/canva.js). Judged on the row as it is NOW: checked here, and again in the same
   * synchronous stretch as each write below, after the last await, so a concurrent edit (new tags
   * while the bytes were being measured) is judged together with the new type.
   */
  const rscope = require('./resource-scope');
  const scope = !content.workspace_id ? null
    : (writer && writer.user) ? rscope.scopeFor(db, writer, content.workspace_id)
    : (scopeUser && scopeUser.id) ? rscope.scopeForUser(db, scopeUser.id, scopeUser.role, content.workspace_id)
    : null;
  const scopeRefused = () => {
    if (!scope) return false;
    const now = db.prepare('SELECT * FROM content WHERE id = ?').get(content.id) || content;
    // Under review the new bytes go to the draft, otherwise to the live row; both views are judged
    // either way (lib/smart-playlist.js ungrantedContentChange).
    const fields = { mime_type: mime, taken_at: takenAt || '', bundle_entry: bundleEntry };
    return require('./smart-playlist').ungrantedContentChange(db, scope, [approvalOn ? { row: now, draft: fields } : { row: now, live: fields }]);
  };
  const discardStaged = () => {
    for (const f of [filepath, thumbnailPath]) {
      const staged = f && resolveWithin(config.contentDir, f);
      if (staged) { try { fs.unlinkSync(staged); } catch (_) { /* best effort */ } }
    }
  };
  if (scopeRefused()) { discardStaged(); return reply(403, rscope.smartPlaylistBody()); }

  // Bump the revision: this is the ONLY operation in the product that changes an asset's bytes
  // without changing its id, so it is the only thing that can make a player's cached copy wrong.
  // Players key their media cache on the revision, so this is what evicts it.
  //
  // strftime seconds can collide with the previous value if a replace lands inside the same second
  // as the upload (a small file, a scripted replace) — and a revision that does not change is a
  // cache that never updates. MAX(now, previous + 1) guarantees it moves.
  // duration_sec comes from the NEW bytes. COALESCE-to-NULL rather than keeping the old value:
  // a replace that turns a video into an image genuinely has no duration, and a stale one would
  // silently become the default for every later playlist add (lib/item-duration.js).
  /*
   * ⚠️ byte_digest IS RE-HASHED FROM THE NEW BYTES, OR THE DIGEST BECOMES A LIE.
   *
   * This is the writer the column's migration note flags most sharply: the row keeps its id and
   * filepath while its CONTENT changes, so a digest carried over from the old bytes describes a
   * file that no longer exists. A mesh peer asking "do you already have this asset?" would then be
   * told yes — matching digest, file present on disk — for ever, and its push would be skipped
   * while the screen played the operator's local replacement instead.
   */
  let newDigest = null;
  try { newDigest = await digestFile(path.join(config.contentDir, filepath)); } catch (e) { newDigest = null; }

  if (approvalOn) {
    // #1192: again after the last await, in the same synchronous stretch as the write.
    if (scopeRefused()) { discardStaged(); return reply(403, rscope.smartPlaylistBody()); }
    const prevDraft = revisions.parseJson(content.draft_json, null) || {};
    revisions.disposeDraftFiles(db, content.id, prevDraft, content);
    const { filepath: _f, thumbnail_path: _t, ...prevFields } = prevDraft;   // keep pending URL/caption edits, drop the old bytes
    const draft = { ...prevFields, filepath, mime_type: mime, file_size: file.size, thumbnail_path: thumbnailPath, width, height, duration_sec: durationSec, byte_digest: newDigest, bundle_entry: bundleEntry, taken_at: takenAt || '' };
    db.prepare('UPDATE content SET draft_json = ? WHERE id = ?').run(JSON.stringify(draft), content.id);
    if (keepHistory) revisions.recordCurrent(db, 'content', content.id, { actor, summary: 'Replaced file (draft)' });
    return reply(200, { ...db.prepare('SELECT * FROM content WHERE id = ?').get(content.id), draft: true, pending_review: true });
  }

  // Delete old file and thumbnail — but only if no other row still points at them. A
  // mesh-received asset is named after its bytes and can legitimately back one row per
  // workspace; replacing one customer's copy must not empty another's screen.
  /*
   * Version history: the bytes being replaced are RETAINED under .history (a move when this row
   * is their only reference, a copy otherwise), and every revision that described them is
   * repointed there, so the previous version stays restorable. Approval on: the new bytes land as
   * a DRAFT next to the live file and nothing a screen shows changes until the draft is reviewed
   * and published (lib/releases.js releaseContentDraft) — that branch returned above.
   *
   * ⚠️ THIS RUNS ONLY ONCE THE NEW BYTES HAVE PASSED EVERY CHECK. It used to run first, before the
   * sniffer, the bundle-boundary check and validateBundle — so a refused replace (a .zip picked for
   * an image, a corrupt file) answered 400 with the row unchanged but its live file already moved
   * into .history and no revision repointed at it. Every screen without a cached copy lost the
   * item, the thumbnail vanished, and restore could not find the old bytes. Nothing may touch the
   * live file until the replacement is certain to be written.
   */
  /*
   * The new bytes go where this workspace writes BEFORE anything about the old ones changes
   * (lib/storage) — the same order the rule above demands of the sniffer. A refused put answers 502
   * with the live row and its file untouched.
   */
  const placedFiles = [{ kind: 'asset', abs: path.join(config.contentDir, filepath), basename: filepath, digest: newDigest }];
  if (thumbnailPath && thumbnailPath !== filepath) placedFiles.push({ kind: 'thumb', abs: path.join(config.contentDir, thumbnailPath), basename: thumbnailPath });
  let storagePlan;
  try {
    storagePlan = await storageLocations.placeFiles({ workspaceId: content.workspace_id, files: placedFiles, mime });
  } catch (e) {
    for (const f of placedFiles) { try { fs.unlinkSync(f.abs); } catch (_) { /* already gone */ } }
    return reply(502, { error: `The file could not be stored: ${e && /Storage/.test(e.name || '') ? e.message : 'the storage backend refused it.'}`, code: 'STORAGE_WRITE_FAILED' });
  }
  // #1192: the last await is behind us. Judged again on the row as it is now, in the same synchronous
  // stretch as the UPDATE below; a refusal releases what was just placed (nothing references it yet).
  if (scopeRefused()) {
    storageLocations.queueRelease(storagePlan.placed.map((p) => ({ ...p, owned: 1 })));
    discardStaged();
    return reply(403, rscope.smartPlaylistBody());
  }

  const prev = revisions.latest(db, 'content', content.id);
  const tag = prev ? `r${prev.rev_no}` : 'r0';
  const retainedFile = keepHistory ? revisions.retainContentFile(db, content.id, content.filepath, tag) : null;
  const retainedThumb = keepHistory ? revisions.retainContentFile(db, content.id, content.thumbnail_path, tag) : null;
  if (!retainedFile) unlinkIfUnreferenced(content.filepath, content.id, 'filepath');
  if (!retainedThumb) unlinkIfUnreferenced(content.thumbnail_path, content.id, 'thumbnail_path');

  db.transaction(() => {
    if (retainedFile) db.prepare('UPDATE revisions SET file_ref = ? WHERE resource_type = ? AND resource_id = ? AND file_ref = ?').run(retainedFile, 'content', content.id, content.filepath);
    if (retainedThumb) db.prepare('UPDATE revisions SET thumb_ref = ? WHERE resource_type = ? AND resource_id = ? AND thumb_ref = ?').run(retainedThumb, 'content', content.id, content.thumbnail_path);
    db.prepare(`UPDATE content
                   SET filepath = ?, mime_type = ?, file_size = ?, thumbnail_path = ?, width = ?, height = ?,
                       duration_sec = ?, byte_digest = ?, bundle_entry = ?, taken_at = ?,
                       video_codec = ?, video_codec_file = ?,
                       updated_at = MAX(CAST(strftime('%s','now') AS INTEGER), COALESCE(NULLIF(updated_at, 0), created_at) + 1)
                 WHERE id = ?`)
      .run(filepath, mime, file.size, thumbnailPath, width, height, durationSec, newDigest, bundleEntry, takenAt || '', videoCodec || null, videoCodec ? filepath : null, content.id);
    // Copies of the OLD bytes that were not retained above are not this row's any more.
    const stale = db.prepare("SELECT * FROM content_locations WHERE content_id = ? AND kind IN ('asset','thumb')").all(content.id);
    db.prepare("DELETE FROM content_locations WHERE content_id = ? AND kind IN ('asset','thumb')").run(content.id);
    storageLocations.queueRelease(stale);
    db.prepare('UPDATE content SET storage_profile_id = NULL, object_key = NULL WHERE id = ?').run(content.id);
    storagePlan.commit(content.id);
    if (keepHistory) revisions.recordCurrent(db, 'content', content.id, { actor, summary: 'Replaced file' });
  })();
  storagePlan.cleanup();

  // 3.0 TV-safe video: copies of the old bytes are stale (their source_file no longer matches);
  // queue the new ones the workspace's TVs need before the payloads go out.
  try { require('./sssp3-fit-rendition').removeFor(content.id); } catch (_) { /* orphan sweep is the fallback */ }
  try { require('./image-as-video-variants').removeFor(content.id); } catch (_) { /* rebuilt on the next payload */ }
  try { require('./video-variants').onContentIngested(db.prepare('SELECT * FROM content WHERE id = ?').get(content.id)); } catch (_) { /* lazily later */ }
  // The old video's first-frame still goes; the new video's is taken in the background (lib/video-poster.js).
  try {
    const poster = require('./video-poster');
    poster.removeFor(content.id);
    poster.onContentIngested(db.prepare('SELECT * FROM content WHERE id = ?').get(content.id));
  } catch (_) { /* the orphan sweep and the backfill are the fallback */ }
  const affected = devicesPlayingContent(content.id);
  pushDevices(reqOrIo, affected);
  // CORPORATE: a replaced video can be LONGER than a store slot allows. Re-judge every slot fill that
  // plays it; one now over the limit stops playing (over_limit) until the store fixes it (spec §3.4).
  try { require('./corporate/fanout').recheckFillsForContent(reqOrIo, content.id); } catch (e) { console.warn(`[content] fill re-check failed: ${e && e.message}`); }

  return reply(200, db.prepare('SELECT * FROM content WHERE id = ?').get(content.id));
}

// pushDevices: also used by lib/cloud-folders.js after it retires a synced item.
module.exports = { replaceContentBytes, pushDevices };
