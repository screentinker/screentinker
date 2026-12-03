// #157 auto-deactivate expired content. A 60s sweep that finds content whose expiry has
// passed, deactivates it (is_active=0), and republishes ONLY the published playlists that
// actually carried it — so already-published fleets stop serving expired items.
//
// Why is_active is the marker (not just expires_at<=now): the sweep must republish each
// expiry EXACTLY ONCE. `is_active=1 AND expired` selects only the not-yet-processed items;
// flipping to 0 removes them from the next sweep's selection. Without the flag every tick
// would re-republish forever. Publish-time filtering (buildSnapshotItems) uses the LIVE
// condition, so a manual publish between expiry and the next tick already drops the item.
//
// Blast radius: republish regenerates a snapshot and pushes to devices, so we touch only
// DISTINCT published playlists that referenced an expired item — never a fleet-wide reload.

const { db } = require('../db/database');
// Scale-out: a sweep on a replica must never act on a COPIED workspace (docs/scale-out-design.md §5.5).
const { LOCAL_ROWS_SQL } = require('../lib/replica-proxy');

let io = null;

function startContentExpiry(socketIo) {
  io = socketIo;
  setInterval(() => { try { sweepExpiredContent(io); } catch (e) { console.error('[content-expiry] sweep error', e); } }, 60000);
  console.log('Content-expiry sweep started');
}

// Returns { expired: [ids], republished: [playlistIds] }. Pure-ish (DB side effects only) so
// tests can drive it directly. `socketIo` is optional — without it the DB flips still happen
// and playlists are republished (snapshot updated); only the device push is skipped.
function sweepExpiredContent(socketIo = io) {
  const expired = db.prepare(
    `SELECT id FROM content WHERE is_active = 1 AND expires_at IS NOT NULL AND expires_at <= strftime('%s','now') AND ${LOCAL_ROWS_SQL('content')}`
  ).all().map(r => r.id);

  if (expired.length === 0) return { expired: [], republished: [] };

  // Which PUBLISHED playlists carry any of the just-expired items? (draft playlists don't
  // serve, so they need no republish — their next publish will filter naturally.)
  const ph = expired.map(() => '?').join(',');
  const affected = db.prepare(`
    SELECT DISTINCT p.id
    FROM playlists p
    JOIN playlist_items pi ON pi.playlist_id = p.id
    WHERE p.status = 'published' AND pi.content_id IN (${ph})
  `).all(...expired).map(r => r.id);
  // A corporate local slot's FALLBACK lives on the slot row, not in playlist_items: the join above
  // cannot see a corporate playlist whose only use of the content is as a fallback.
  try {
    for (const r of db.prepare(`SELECT DISTINCT p.id FROM playlists p JOIN corporate_slots s ON s.playlist_id = p.id
                                 WHERE p.status = 'published' AND s.retired_at IS NULL AND s.fallback_content_id IN (${ph})`).all(...expired)) {
      if (!affected.includes(r.id)) affected.push(r.id);
    }
  } catch (_) { /* no corporate tables */ }

  /*
   * ⚠️ APPROVAL workspaces: also every playlist whose LIVE copy plays the content, whatever its status
   * or current rows. A parent waiting for review still shows its last release, and a draft that
   * removed the item still has it live; a smart playlist with pending rule edits likewise. Their
   * republish there is rebuilt from what was released (routes/playlists.js systemRepublishMode), so
   * this only takes the expired item off screens. A PUBLISHED smart playlist is left to the smart
   * refresh below (its own gate). Without approval nothing changes: a draft's publish would put the
   * draft live, so drafts are left alone as always. Local rows only (w.origin_node_id IS NULL, the
   * LOCAL_ROWS_SQL rule): a copied workspace is the primary's to publish.
   */
  try {
    const like = (v) => `%${String(v).replace(/[\\%_]/g, (c) => '\\' + c)}%`;
    // The campaign too: a layout's side zones live only there (the snapshot keeps the main zone). And
    // a corporate playlist's composable. Fixed SQL per schema shape (no column name from data).
    const probe = require('../lib/corporate/schema-probe');
    const hasCampaign = probe.hasColumn(db, 'playlists', 'published_campaign');
    const hasComposable = probe.hasColumn(db, 'playlists', 'published_composable');
    const q = db.prepare(`SELECT p.id FROM playlists p JOIN workspaces w ON w.id = p.workspace_id
                           WHERE w.require_approval = 1 AND w.origin_node_id IS NULL AND p.published_snapshot IS NOT NULL
                             AND (p.smart_rules IS NULL OR p.status != 'published')
                             AND (p.published_snapshot LIKE ? ESCAPE '\\'
                                  ${hasCampaign ? "OR p.published_campaign LIKE ? ESCAPE '\\'" : ''}
                                  ${hasComposable ? "OR p.published_composable LIKE ? ESCAPE '\\'" : ''})`);
    for (const cid of expired) {
      const args = [like(cid), ...(hasCampaign ? [like(cid)] : []), ...(hasComposable ? [like(cid)] : [])];
      for (const r of q.all(...args)) if (!affected.includes(r.id)) affected.push(r.id);
    }
  } catch (e) { console.error('[content-expiry] approval-workspace lookup failed', e); }

  // Deactivate in one statement (the once-only marker flip).
  db.prepare(`UPDATE content SET is_active = 0 WHERE id IN (${ph})`).run(...expired);

  // Republish each affected playlist once — buildSnapshotItems now drops the dead items.
  const { publishPlaylist } = require('../routes/playlists');
  for (const playlistId of affected) {
    try { publishPlaylist(playlistId, socketIo); }
    catch (e) { console.error(`[content-expiry] republish failed for playlist ${playlistId}`, e); }
  }

  // Smart playlists select by rule, not by playlist_items, so the join above cannot see them.
  // Re-resolve the published ones in each workspace that just lost content.
  try {
    const smart = require('../lib/smart-playlist');
    const spaces = db.prepare(`SELECT DISTINCT workspace_id FROM content WHERE id IN (${ph})`).all(...expired);
    for (const w of spaces) smart.refreshNow(db, (id, seen) => publishPlaylist(id, socketIo, seen), w.workspace_id);
  } catch (e) { console.error('[content-expiry] smart playlist refresh failed', e); }

  console.log(`[content-expiry] deactivated ${expired.length} item(s), republished ${affected.length} playlist(s)`);
  return { expired, republished: affected };
}

module.exports = { startContentExpiry, sweepExpiredContent };
