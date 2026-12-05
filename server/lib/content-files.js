'use strict';

const fs = require('fs');
const path = require('path');
const { db } = require('../db/database');
const config = require('../config');

/*
 * ⚠️ NEVER UNLINK A FILE ANOTHER ROW IS STILL USING.
 *
 * For most of this product's life one row meant one file, because every upload minted its own uuid
 * filename and two rows could not collide. Content received over the mesh is stored under the
 * sha256 of its bytes instead, so the same file legitimately backs one row per workspace — that is
 * tenancy working correctly, and it means a delete can no longer assume it owns what it points at.
 *
 * Without this check, deleting one customer's copy of a shared asset unlinks the bytes out from
 * under every other workspace holding it, and every panel that has not already cached the file
 * 404s. The thumbnail is worse: its name is derived from the filepath, so it is shared even when
 * only one row records a thumbnail_path of its own.
 *
 * ⚠️ It lives in lib/ rather than beside its first caller because "who else points at these bytes"
 * is one question with one answer, and the moment it is answered in two places they disagree. That
 * is the fan-out-helper lesson (lib/devices-playing.js) applied to deletion.
 *
 * Counted, not assumed. The column name is interpolated, so it is checked against a fixed set
 * first — it is never caller data, and this keeps it never being caller data by accident.
 */
/*
 * ⚠️ COUNTED ACROSS EVERY REFCOUNTED COLUMN, NOT JUST THE ONE BEING RELEASED. All three columns
 * name files in the same contentDir, so "is anyone else using these bytes" has to ask all of them.
 * Counting only the given column let one tenant point its own subtitle_url at another tenant's
 * filepath (PUT /:id used to store any string) and then delete its row: the subtitle refcount saw
 * no other subtitle_url and unlinked the other tenant's media. The keeper row itself is still
 * excluded in every column, because an image's thumbnail_path legitimately equals its own filepath
 * and counting that would keep the file forever.
 */
const REFCOUNTED_COLUMNS = Object.freeze(['filepath', 'thumbnail_path', 'subtitle_url']);

function unlinkIfUnreferenced(rel, keeperId, column) {
  if (!rel) return { unlinked: false, reason: 'nothing to remove' };
  if (!REFCOUNTED_COLUMNS.includes(column)) throw new Error(`refusing to refcount on ${column}`);

  const base = path.basename(rel);
  const refersTo = REFCOUNTED_COLUMNS.map((c) => `(${c} = ? OR ${c} LIKE ?)`).join(' OR ');
  const others = db.prepare(
    `SELECT COUNT(*) AS n FROM content WHERE id != ? AND (${refersTo})`,
  ).get(keeperId, ...REFCOUNTED_COLUMNS.flatMap(() => [base, `%/${base}`]));

  if (others && others.n > 0) return { unlinked: false, reason: 'still referenced', others: others.n };

  const p = path.join(config.contentDir, base);
  if (!fs.existsSync(p)) return { unlinked: false, reason: 'already gone' };
  try {
    fs.unlinkSync(p);
    return { unlinked: true };
  } catch (e) {
    return { unlinked: false, reason: 'best-effort' };
  }
}

module.exports = { unlinkIfUnreferenced, REFCOUNTED_COLUMNS };

/*
 * ⚠️ RETURNING THE ALLOWANCE WHEN MESH-RECEIVED CONTENT IS DELETED.
 *
 * write_bytes_used only ever went up. There was one mutation of it in the tree and it was `+ ?`,
 * so an operator's storage grant was a one-way ratchet: a 20 GB allowance that had cycled through
 * 20 GB of rotated campaigns was permanently exhausted, with no remedy short of editing SQLite.
 * Worse, the route that sets a budget refuses any value below `used` and tells the operator to
 * "remove some of it first" — advice that could not work, because removing it changed nothing.
 *
 * The number was written as CONSUMPTION ("bytes ever pushed") and presented as CAPACITY ("storage
 * you are lending"). Those are the same figure only until something is deleted, which for signage
 * is weekly.
 *
 * Called with the provenance row still present, and does both halves in one transaction: a refund
 * without the deletion would double-refund on the next delete.
 */
function releaseMeshProvenance(contentId) {
  const prov = db.prepare(
    'SELECT edge_id, bytes FROM mesh_content_provenance WHERE local_content_id = ?',
  ).all(contentId);
  if (!prov.length) return { released: 0 };

  let released = 0;
  db.transaction(() => {
    for (const row of prov) {
      if (row.edge_id && row.bytes > 0) {
        db.prepare(`UPDATE mesh_edges
                       SET write_bytes_used = MAX(0, COALESCE(write_bytes_used,0) - ?)
                     WHERE id = ?`).run(row.bytes, row.edge_id);
        released += row.bytes;
      }
    }
    db.prepare('DELETE FROM mesh_content_provenance WHERE local_content_id = ?').run(contentId);
  })();
  return { released };
}

module.exports.releaseMeshProvenance = releaseMeshProvenance;

/*
 * Remove a content row that NOTHING references, and everything that goes with it.
 *
 * ⚠️ ONLY VALID FOR UNREFERENCED CONTENT, and the caller must have established that. The general
 * deletion path is purgeContentRow in routes/content.js, which additionally rewrites published
 * snapshots and tells the affected panels — work that is precisely what is unnecessary here,
 * because "unreferenced" already means no playlist item and no snapshot mentions it. Calling this
 * on referenced content would leave a playlist pointing at a row that no longer exists.
 *
 * It exists so the mesh purge verb does not hand-roll a fourth deletion. Refcounted unlink, the
 * provenance row, and the storage allowance all belong together — that is the whole reason they are
 * in one place.
 */
function removeUnreferencedContent(contentId) {
  const row = db.prepare('SELECT * FROM content WHERE id = ?').get(contentId);
  if (!row) return { removed: false, reason: 'already gone' };

  unlinkIfUnreferenced(row.filepath, row.id, 'filepath');
  unlinkIfUnreferenced(row.thumbnail_path, row.id, 'thumbnail_path');
  unlinkIfUnreferenced(row.subtitle_url, row.id, 'subtitle_url');
  require('./content-audio-tracks').removeAllForContent(row.id); // per-language narration tracks + files
  try { require('./video-poster').removeFor(row.id); } catch (_) { /* the orphan sweep gets it */ }
  releaseMeshProvenance(row.id);
  db.prepare('DELETE FROM content WHERE id = ?').run(row.id);
  // Copies in a storage backend: rows now, objects once nothing else names them (lib/storage).
  require('./storage/locations').releaseDeletedContent([row.id]);
  return { removed: true, bytes: row.file_size || 0 };
}

module.exports.removeUnreferencedContent = removeUnreferencedContent;

/*
 * ⚠️ AFTER A TENANT CASCADE COMMITS, ITS BYTES GO TOO. Audit F23: deleteWorkspaceCascade,
 * deleteOrgCascade and deleteUserCascade (lib/user-deletion.js) deleted content ROWS only, so a
 * deleted customer's media, thumbnails, subtitles and retained .history copies stayed in
 * config.contentDir - which is served publicly at /uploads/content - forever. Only the stale-account
 * purge unlinked anything, by hand, and it skipped .history.
 *
 * `rows` are the content rows the cascade removed ({ id, filepath, thumbnail_path, subtitle_url,
 * file_size }). MUST be called only once those rows are committed as gone: the refcount then sees
 * exactly the rows that survive, so mesh-shared bytes another workspace still serves are kept, and
 * a cascade that rolled back never reaches here with its files already unlinked.
 * `unlink(rel, column)` is injectable (account-cleanup's tests); it defaults to the refcounted one.
 */
function removeDeletedContentFiles(rows, { unlink } = {}) {
  const rm = unlink || ((rel, column) => unlinkIfUnreferenced(rel, '__deleted_tenant__', column));
  const out = { files_removed: 0, bytes_freed: 0 };
  for (const r of rows || []) {
    try {
      if (r.filepath && rm(r.filepath, 'filepath').unlinked) { out.files_removed++; out.bytes_freed += r.file_size || 0; }
      if (r.thumbnail_path) rm(r.thumbnail_path, 'thumbnail_path');
      if (r.subtitle_url) rm(r.subtitle_url, 'subtitle_url');
      require('./content-audio-tracks').removeAllForContent(r.id); // per-language narration tracks + files
      require('./revisions').removeRetainedFiles(r.id);
      // Bucket copies (asset, thumbnail, subtitle, retained history) of the deleted row, refcounted.
      require('./storage/locations').releaseDeletedContent([r.id]);
    } catch (e) {
      console.warn(`[content-files] could not remove files of deleted content ${r.id}: ${e.message}`);
    }
  }
  // The rows' first-frame stills (lib/video-poster.js): the delete trigger already took their poster
  // rows, so the files are now orphans. Swept here rather than left to the next periodic pass.
  if (rows && rows.length) { try { require('./video-poster').sweepOrphans(); } catch (_) { /* the periodic sweep gets them */ } }
  return out;
}

module.exports.removeDeletedContentFiles = removeDeletedContentFiles;
