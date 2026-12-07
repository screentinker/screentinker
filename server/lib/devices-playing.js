'use strict';

const { db } = require('../db/database');

/*
 * "Which devices are actually playing X?" — in ONE place.
 *
 * ⚠️ This question has been got wrong five separate times, always the same way: a hand-written
 * `JOIN playlist_items pi ON pi.playlist_id = d.playlist_id`. There is even a comment in
 * routes/playlists.js noting it was "the THIRD time this exact shape has bitten" — sitting directly
 * above a fourth instance of it. A fan-out that forgets a case is the recurring bug in this
 * codebase, so this is a shared helper rather than a sixth thing to remember.
 *
 * Two cases every caller must handle and most did not:
 *
 * 1. **Inheritance.** devices.playlist_id is NULL for a screen that inherits from its group or
 *    wall — the copies were removed when the resolver landed. Joining on the raw column silently
 *    skips exactly those screens, so a widget edit or a replaced video never reaches them.
 *
 * 2. **Nesting.** A playlist's rows hold a CHILD REFERENCE, not the child's items. A widget or a
 *    content file living inside a nested playlist does not appear in the parent's playlist_items at
 *    all, even though the parent's flattened snapshot plays it. Depth is capped at 1
 *    (MAX_NEST_DEPTH), so one hop is exhaustive.
 */

// Devices whose RESOLVED playlist is this one. Inheritance-aware by construction.
function devicesOnPlaylist(playlistId) {
  return db.prepare('SELECT device_id AS id FROM device_resolved_playlist WHERE playlist_id = ?')
    .all(playlistId).map((r) => r.id);
}

/*
 * Shared shape: devices whose resolved playlist contains `column = ?`, directly or one level down —
 * plus devices that can only reach it through a TRIGGER.
 *
 * ⚠️ The trigger case is the third one every hand-written version forgot. A device whose trigger
 * targets a playlist plays that playlist's items when the trigger fires, so it is showing this
 * widget or this file even though its base playlist has never mentioned either. pushToDevices in
 * routes/playlists.js already learned this the hard way; there is no reason for the widget and
 * content pushes to learn it separately.
 */
// Playlists holding an item directly or through one nested child (the zone-source case below).
// Two fixed statements, not a column name spliced into SQL.
const HOLDERS_SQL = {
  widget_id: `SELECT DISTINCT playlist_id AS id FROM playlist_items WHERE widget_id = ?
    UNION SELECT DISTINCT parent.playlist_id AS id FROM playlist_items parent
      JOIN playlist_items kid ON kid.playlist_id = parent.child_playlist_id WHERE kid.widget_id = ?`,
  content_id: `SELECT DISTINCT playlist_id AS id FROM playlist_items WHERE content_id = ?
    UNION SELECT DISTINCT parent.playlist_id AS id FROM playlist_items parent
      JOIN playlist_items kid ON kid.playlist_id = parent.child_playlist_id WHERE kid.content_id = ?`,
};

// Screens whose resolved playlist holds the item directly or one nesting level down (the base case).
function devicesResolvingItem(column, value) {
  return db.prepare(`
    SELECT DISTINCT d.id AS id
      FROM devices d
      JOIN device_resolved_playlist r ON r.device_id = d.id
      JOIN playlist_items top ON top.playlist_id = r.playlist_id
      LEFT JOIN playlist_items nested ON nested.playlist_id = top.child_playlist_id
     WHERE top.${column} = ? OR nested.${column} = ?
  `).all(value, value).map((x) => x.id);
}

function devicesPlayingItem(column, value) {
  const ids = new Set(devicesResolvingItem(column, value));

  /*
   * #1006 ATTRACT PLAYLISTS, the seventh case. An interactive kiosk widget can name a playlist to
   * loop when nobody touches the screen; its items travel in the payload's attract_playlists, so a
   * widget or file inside it reaches every screen playing that kiosk widget. The kiosk widget is
   * looked up through the base case only, so one attract playlist naming another can never recurse.
   */
  try {
    for (const wid of require('./kiosk-attract').kioskWidgetsLoopingItem(db, column, value)) {
      for (const devId of devicesResolvingItem('widget_id', wid)) ids.add(devId);
    }
  } catch (e) { console.warn(`[devices-playing] attract fan-out failed: ${e && e.message}`); }

  try {
    const { devicesForTriggerTarget } = require('./device-triggers');
    // Which playlists hold this item at all — those are the ones a trigger could be pointing at.
    for (const p of db.prepare(`SELECT DISTINCT playlist_id FROM playlist_items WHERE ${column} = ?`).all(value)) {
      for (const devId of devicesForTriggerTarget(db, p.playlist_id)) ids.add(devId);
    }
  } catch (e) { console.warn(`[devices-playing] trigger fan-out failed: ${e && e.message}`); }

  /*
   * ⚠️ CAMPAIGN ZONE SOURCES, the sixth case (lib/campaign.js). A layout item's zone can play
   * another playlist (playlist_item_zone_sources), so a widget or file in that SOURCE playlist
   * reaches every screen whose resolved playlist holds the layout item, directly or one nesting
   * level down, and every screen whose trigger targets it. The join above never sees it: the source
   * playlist is nobody's resolved playlist. Sources hold the item directly or through one nested child.
   */
  try {
    const holders = new Set(db.prepare(column === 'content_id' ? HOLDERS_SQL.content_id : HOLDERS_SQL.widget_id)
      .all(value, value).map((r) => r.id));
    if (holders.size) {
      const campaigns = new Set();
      const using = db.prepare(`SELECT DISTINCT pi.playlist_id AS id FROM playlist_item_zone_sources s
                                  JOIN playlist_items pi ON pi.id = s.item_id WHERE s.playlist_id = ?`);
      const parents = db.prepare('SELECT DISTINCT playlist_id AS id FROM playlist_items WHERE child_playlist_id = ?');
      for (const h of holders) {
        for (const c of using.all(h)) {
          campaigns.add(c.id);
          for (const p of parents.all(c.id)) campaigns.add(p.id);   // a layout item inside a nested playlist
        }
      }
      let triggerTargets = null;
      try { triggerTargets = require('./device-triggers').devicesForTriggerTarget; } catch (_) { triggerTargets = null; }
      for (const c of campaigns) {
        for (const devId of devicesOnPlaylist(c)) ids.add(devId);
        if (triggerTargets) for (const devId of triggerTargets(db, c)) ids.add(devId);
      }
    }
  } catch (e) { /* no campaign tables (a hand-built fixture) */ }

  /*
   * #1094 ZONE OVERRIDES, the eighth case (lib/zone-overrides.js). A screen or group can play a
   * playlist in one zone; that playlist is nobody's resolved playlist, so a widget or file in it
   * reaches no screen through the joins above. Holders: the item directly or through one nested child.
   */
  try {
    const holders = db.prepare(column === 'content_id' ? HOLDERS_SQL.content_id : HOLDERS_SQL.widget_id).all(value, value);
    const zo = require('./zone-overrides');
    for (const h of holders) for (const devId of zo.devicesUsingPlaylist(db, h.id)) ids.add(devId);
  } catch (e) { /* no override table (a hand-built fixture) */ }

  /*
   * ⚠️ CORPORATE — the fourth and fifth cases, same rule: kept in this helper, not a new call site.
   *   (a) STORE SLOT CONTENT. A fill playlist is never any screen's resolved playlist: mandated
   *       screens resolve to head office's playlist and play the fill spliced into it. So a widget
   *       or file inside a store's slot content reaches no screen through the join above.
   *   (b) SLOT FALLBACKS. A fallback lives on the slot row (corporate_slots), not in playlist_items.
   * Head office's own items need nothing extra: the resolved playlist IS the corporate one.
   */
  try {
    const fillsLib = require('./corporate/fills');
    for (const f of db.prepare(`SELECT DISTINCT f.fill_playlist_id FROM corporate_slot_fills f
        JOIN playlist_items pi ON pi.playlist_id = f.fill_playlist_id WHERE pi.${column} = ?`).all(value)) {
      for (const devId of fillsLib.devicesPlayingFill(db, f.fill_playlist_id)) ids.add(devId);
    }
    const fb = column === 'content_id' ? 'fallback_content_id' : 'fallback_widget_id';
    for (const s of db.prepare(`SELECT DISTINCT playlist_id FROM corporate_slots WHERE ${fb} = ?`).all(value)) {
      for (const devId of devicesOnPlaylist(s.playlist_id)) ids.add(devId);
    }
  } catch (e) { /* no corporate tables (a hand-built fixture) */ }

  return [...ids];
}

const devicesPlayingWidget = (widgetId) => devicesPlayingItem('widget_id', widgetId);
const devicesPlayingContent = (contentId) => devicesPlayingItem('content_id', contentId);

module.exports = { devicesOnPlaylist, devicesPlayingWidget, devicesPlayingContent, devicesResolvingItem };
