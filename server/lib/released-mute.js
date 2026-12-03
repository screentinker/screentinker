'use strict';

/*
 * Bring a playlist's released rows (published_structure) in line with the mute flags screens play.
 *
 * A mute toggle patches the live copy in place (lib/mute-sync.js). Before approval workspaces
 * rebuilt playlists from published_structure on a system republish (routes/playlists.js
 * systemRepublishMode), only published_snapshot was patched, so a playlist muted then still says
 * muted=0 in its released rows. Rebuilt from them, screens would start playing audio someone muted,
 * and a never-released child's draft could claim the parent's own muted item as if it were not the
 * parent's (the pool subtraction compares mute too) and play it twice.
 *
 * So, once at startup (db/database.js) and whenever a workspace turns approval on
 * (lib/approvals.js), the live mute flags are copied into the released rows of that workspace's
 * playlists. Idempotent: a row already matching is left alone, and nothing is written when nothing
 * differs. Per occurrence where the counts line up; otherwise only when every live occurrence of
 * that content or widget agrees (which is what mute-sync writes: it flips every match).
 *
 * Takes `db` and requires nothing that loads the database module, so the migration can call it.
 */
function keyOf(it) {
  if (!it || typeof it !== 'object' || it.child_playlist_id) return null;
  if (it.content_id) return 'c:' + it.content_id;
  if (it.widget_id) return 'w:' + it.widget_id;
  return null;
}

const SELECT_GATED = `SELECT p.id, p.published_snapshot, p.published_structure FROM playlists p
                        JOIN workspaces w ON w.id = p.workspace_id
                       WHERE w.require_approval = 1 AND p.published_snapshot IS NOT NULL AND p.published_structure IS NOT NULL`;

function syncReleasedMute(db, { workspaceId = null } = {}) {
  let rows;
  try {
    rows = workspaceId ? db.prepare(`${SELECT_GATED} AND p.workspace_id = ?`).all(workspaceId) : db.prepare(SELECT_GATED).all();
  } catch (_) { return 0; }   // a schema without these columns has nothing to sync
  const upd = db.prepare('UPDATE playlists SET published_structure = ? WHERE id = ?');
  let changed = 0;
  for (const r of rows) {
    let snap, struct;
    try { snap = JSON.parse(r.published_snapshot); struct = JSON.parse(r.published_structure); } catch (_) { continue; }
    if (!Array.isArray(snap) || !Array.isArray(struct)) continue;
    const live = new Map();
    for (const it of snap) { const k = keyOf(it); if (k) { if (!live.has(k)) live.set(k, []); live.get(k).push(it.muted ? 1 : 0); } }
    const own = new Map();
    for (const it of struct) { const k = keyOf(it); if (k) { if (!own.has(k)) own.set(k, []); own.get(k).push(it); } }
    let dirty = false;
    for (const [k, list] of own) {
      const vals = live.get(k);
      if (!vals || !vals.length) continue;
      const same = vals.every((v) => v === vals[0]);
      list.forEach((it, i) => {
        const v = same ? vals[0] : (vals.length === list.length ? vals[i] : null);
        if (v === null) return;
        if ((it.muted ? 1 : 0) !== v) { it.muted = v; dirty = true; }
      });
    }
    if (dirty) { upd.run(JSON.stringify(struct), r.id); changed++; }
  }
  return changed;
}

/*
 * The one-time startup run (db/database.js). Recorded in schema_migrations ONLY when the sync
 * succeeded: a run that threw is logged and retried at the next start, and never blocks boot.
 * Calls through module.exports so a test can make the sync fail once.
 */
const BACKFILL_ID = 'released_mute_from_snapshot_v1';
function runBackfillOnce(db) {
  if (db.prepare('SELECT 1 FROM schema_migrations WHERE id = ?').get(BACKFILL_ID)) return { ran: false };
  let n;
  try {
    n = module.exports.syncReleasedMute(db);
  } catch (e) {
    console.warn(`[migrate] released mute sync failed, will retry at the next start: ${e && e.message}`);
    return { ran: true, ok: false };
  }
  if (n > 0) console.log(`[migrate] released rows: mute synced from the live copy for ${n} playlist(s)`);
  db.prepare('INSERT OR IGNORE INTO schema_migrations (id) VALUES (?)').run(BACKFILL_ID);
  return { ran: true, ok: true, changed: n };
}

module.exports = { syncReleasedMute, runBackfillOnce, BACKFILL_ID };
