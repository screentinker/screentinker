'use strict';

/*
 * Is this content referenced by something a PLAYER is entitled to fetch it for?
 *
 * The public /api/content/:id/{file,thumbnail,bundle} routes serve anonymous players, gated on the
 * content being in use: in a playlist, or in a widget in the content's own workspace (scoped so a
 * user elsewhere cannot unlock it by naming the UUID in a widget of their own).
 *
 * ⚠️ AND AS A DEVICE'S DEFAULT CONTENT. The standby image is sent to players top-level, outside any
 * playlist, and the Android player downloads it through /file like every other local asset so it
 * can show offline. The gate did not know about it, so the download was refused with 403 and the
 * standby never reached an Android screen unless the same image also happened to sit in a
 * playlist. Found while testing the offline fallback on the emulator. Scoped to devices in the
 * content's workspace, for the same reason as the widget lookup.
 *
 * ⚠️ AND AS A SLIDE'S OWN PHOTO OR CLIP (#948). A slide stores the bare content id
 * (background_video_content_id, an element's content_id), never a /api/content/ URL, so the widget
 * lookup above never matched it. The page itself loads it from /uploads/content and did not care;
 * the Android player, which now caches a slide's media through /file like every other asset
 * (widget_media, lib/slide-media.js), was refused with 403 and kept streaming. The LIKE only
 * narrows the scan; slideContentIds decides, so an id that merely appears in some other field of a
 * widget unlocks nothing. Same workspace scoping.
 */
function isReferencedForPlayers(db, content) {
  if (db.prepare('SELECT 1 FROM playlist_items WHERE content_id = ? LIMIT 1').get(content.id)) return true;
  // Perf note: LIKE scan on widgets.config is O(n) per request. Fine at current scale; revisit with
  // a content_widget_refs join table if this grows.
  if (db.prepare('SELECT 1 FROM widgets WHERE workspace_id = ? AND config LIKE ? LIMIT 1')
    .get(content.workspace_id, `%/api/content/${content.id}/%`)) return true;
  if (db.prepare('SELECT 1 FROM devices WHERE default_content_id = ? AND workspace_id = ? LIMIT 1')
    .get(content.id, content.workspace_id)) return true;
  return referencedBySlide(db, content);
}

// Candidate widgets read per request; a library with more widgets naming one asset is not real.
const MAX_SLIDE_CANDIDATES = 200;
function referencedBySlide(db, content) {
  if (!content.workspace_id || typeof content.id !== 'string' || !content.id) return false;
  const rows = db.prepare(`SELECT config FROM widgets WHERE workspace_id = ? AND config LIKE ? LIMIT ${MAX_SLIDE_CANDIDATES}`)
    .all(content.workspace_id, `%"${content.id}"%`);
  if (!rows.length) return false;
  const { slideContentIds } = require('./slide-media');
  for (const r of rows) {
    let cfg;
    try { cfg = JSON.parse(r.config || '{}'); } catch (_) { continue; }
    if (slideContentIds(cfg).includes(content.id)) return true;
    // A slide-kind TEMPLATE (config.template is its "<catalog>/<id>"; a slide's is an object) lists
    // its photos as widget_media too (lib/widget-offline.js): the same answer, worked out the same way.
    if (cfg && typeof cfg.template === 'string') {
      const off = require('./widget-offline').offlineOf(db, { widget_type: 'template', config: r.config, workspace_id: content.workspace_id });
      if (off.media && off.media.some((m) => m && m.content_id === content.id)) return true;
    }
  }
  return false;
}

module.exports = { isReferencedForPlayers };
