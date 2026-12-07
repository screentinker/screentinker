'use strict';

/*
 * #1094 ZONE OVERRIDES: a screen or a group plays its own playlist in ONE zone of the layout,
 * while the other zones keep the shared playlist.
 *
 * The case from the issue: a corporate layout whose video and logo zones are the same everywhere,
 * and whose offers zone shows a different playlist per region. Without this, each region needed a
 * copy of the whole playlist (or a campaign) just to change one zone.
 *
 * One row per (target, zone): target_type 'device' | 'group', the zone (layout_zones.id) and the
 * playlist that zone plays there. Applied when the payload is built (ws/deviceSocket.js), never
 * baked into a snapshot, so a publish of either playlist reaches the screen as before:
 *
 *   - Precedence: the screen's own row, else its groups' rows in the order the resolver picks a
 *     group playlist (priority, then age, then id), else the shared playlist's items for that zone.
 *   - A plain layout playlist: the zone's items in `assignments` (keyed by zone_id, which every
 *     player buckets on) are replaced by the override playlist's published items.
 *   - A campaign (lib/campaign.js): every layout step whose layout holds the zone plays it there.
 *   - Not applied under head office (corporate), an emergency or CAP alert, an automation hook, or
 *     on a video wall: those decide the whole screen. In a synced group only group rows apply, so
 *     the members stay alike.
 *   - An override playlist that was never published leaves the zone as it was; a published but
 *     empty one empties the zone, as the operator chose.
 */

const TARGETS = Object.freeze(['device', 'group']);

/** zone_id -> { playlist_id, source: 'device' | 'group', group_id } for this screen. */
function forDevice(db, deviceId, { groupsOnly = false } = {}) {
  const out = new Map();
  if (!deviceId) return out;
  try {
    if (!groupsOnly) {
      for (const r of db.prepare("SELECT zone_id, playlist_id FROM zone_overrides WHERE target_type = 'device' AND target_id = ?").all(deviceId)) {
        out.set(r.zone_id, { playlist_id: r.playlist_id, source: 'device', group_id: null });
      }
    }
    // Same order as the resolver's group playlist (lib/playlist-resolver-sql.js INHERITED_VIEW).
    const rows = db.prepare(`
      SELECT o.zone_id, o.playlist_id, o.target_id AS group_id
        FROM zone_overrides o
        JOIN device_group_members m ON m.group_id = o.target_id
        JOIN device_groups g ON g.id = o.target_id
       WHERE o.target_type = 'group' AND m.device_id = ?
       ORDER BY g.priority DESC, g.created_at ASC, g.id ASC`).all(deviceId);
    for (const r of rows) {
      if (!out.has(r.zone_id)) out.set(r.zone_id, { playlist_id: r.playlist_id, source: 'group', group_id: r.group_id });
    }
  } catch (_) { /* pre-migration schema: no overrides */ }
  return out;
}

/**
 * The published items of `playlistId` for one zone, each tagged with that zone, or null when the
 * playlist is gone, in another workspace, or was never published (the zone then keeps what it had).
 */
function zoneItems(db, playlistId, zoneId, workspaceId) {
  const p = db.prepare('SELECT published_snapshot, workspace_id FROM playlists WHERE id = ?').get(playlistId);
  if (!p || (workspaceId && p.workspace_id !== workspaceId) || p.published_snapshot == null) return null;
  let items;
  try { items = JSON.parse(p.published_snapshot); } catch (_) { return null; }
  if (!Array.isArray(items)) return null;
  return items.filter((x) => x && typeof x === 'object').map((x) => ({ ...x, zone_id: zoneId }));
}

/**
 * zone_id -> items for every override of this screen whose playlist is published.
 * `prepare(items)` runs the same per-item passes the base playlist got (revisions, live strip).
 */
function itemsForDevice(db, device, { groupsOnly = false, prepare = (l) => l } = {}) {
  const out = new Map();
  if (!device || !device.id) return out;
  for (const [zoneId, o] of forDevice(db, device.id, { groupsOnly })) {
    const items = zoneItems(db, o.playlist_id, zoneId, device.workspace_id || null);
    if (items) out.set(zoneId, prepare(items));
  }
  return out;
}

/**
 * The plain layout path: drop every item of each overridden zone that is in `zones` and put the
 * override's items in its place. Zones the layout does not have are left alone (the row waits for a
 * layout that has them). Order: the other zones' items first, as they were, then each override.
 */
function applyToAssignments(assignments, zones, byZone) {
  if (!byZone || !byZone.size || !Array.isArray(zones) || !zones.length) return assignments;
  const here = new Set(zones.map((z) => z && z.id).filter(Boolean));
  const active = [...byZone.keys()].filter((z) => here.has(z));
  if (!active.length) return assignments;
  const drop = new Set(active);
  const out = (Array.isArray(assignments) ? assignments : []).filter((a) => !(a && drop.has(a.zone_id)));
  for (const z of active) for (const it of byZone.get(z)) out.push(it);
  return out;
}

/**
 * Checks before a row is written. `target` is the device or group row; `zoneId` and `playlistId`
 * as given. Another tenant's zone or playlist answers 404, like one that does not exist.
 * @returns {{status:number,error:string}|null}
 */
function refusal(db, { targetType, target, zoneId, playlistId, req }) {
  if (!TARGETS.includes(targetType)) return { status: 400, error: "target must be 'device' or 'group'" };
  if (!target || !target.workspace_id) return { status: 404, error: 'Not found' };
  if (typeof zoneId !== 'string' || !zoneId) return { status: 400, error: 'zone_id is required' };
  const zone = db.prepare('SELECT z.id, z.layout_id, l.workspace_id FROM layout_zones z JOIN layouts l ON l.id = z.layout_id WHERE z.id = ?').get(zoneId);
  if (!zone || zone.workspace_id !== target.workspace_id) return { status: 404, error: 'Zone not found' };
  if (targetType === 'device' && target.wall_id) {
    return { status: 400, error: 'This screen is part of a video wall, which plays one layout across all its screens. Set the zone on the wall\'s playlist instead.' };
  }
  if (typeof playlistId !== 'string' || !playlistId) return { status: 400, error: 'playlist_id is required' };
  // Same rules as a campaign zone's playlist: same workspace, not head office's, and a plain list.
  return require('./campaign').zoneSourceRefusal(db, null, playlistId, target.workspace_id, req);
}

/** Rows for one target, with names for the dashboard. */
function listFor(db, targetType, targetId) {
  try {
    return db.prepare(`
      SELECT o.zone_id, o.playlist_id, o.updated_at, z.name AS zone_name, z.layout_id, l.name AS layout_name, p.name AS playlist_name
        FROM zone_overrides o
        LEFT JOIN layout_zones z ON z.id = o.zone_id
        LEFT JOIN layouts l ON l.id = z.layout_id
        LEFT JOIN playlists p ON p.id = o.playlist_id
       WHERE o.target_type = ? AND o.target_id = ?
       ORDER BY l.name, z.sort_order, z.name`).all(targetType, targetId);
  } catch (_) { return []; }
}

function set(db, { targetType, targetId, workspaceId, zoneId, playlistId }) {
  const now = Math.floor(Date.now() / 1000);
  db.prepare(`INSERT INTO zone_overrides (target_type, target_id, zone_id, playlist_id, workspace_id, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT (target_type, target_id, zone_id) DO UPDATE SET playlist_id = excluded.playlist_id, updated_at = excluded.updated_at`)
    .run(targetType, targetId, zoneId, playlistId, workspaceId, now, now);
}

function clear(db, { targetType, targetId, zoneId }) {
  return db.prepare('DELETE FROM zone_overrides WHERE target_type = ? AND target_id = ? AND zone_id = ?').run(targetType, targetId, zoneId).changes;
}

/** The screens a target's rows reach: the device itself, or every member of the group. */
function devicesForTarget(db, targetType, targetId) {
  if (targetType === 'device') return [targetId];
  try { return db.prepare('SELECT device_id FROM device_group_members WHERE group_id = ?').all(targetId).map((r) => r.device_id); }
  catch (_) { return []; }
}

/** Every screen with a row (its own or a group's) naming `playlistId`: the publish fan-out. */
function devicesUsingPlaylist(db, playlistId) {
  const ids = new Set();
  try {
    for (const r of db.prepare("SELECT target_id FROM zone_overrides WHERE target_type = 'device' AND playlist_id = ?").all(playlistId)) ids.add(r.target_id);
    for (const r of db.prepare(`SELECT m.device_id FROM zone_overrides o JOIN device_group_members m ON m.group_id = o.target_id
                                 WHERE o.target_type = 'group' AND o.playlist_id = ?`).all(playlistId)) ids.add(r.device_id);
  } catch (_) { /* pre-migration */ }
  return [...ids];
}

/** Screens and groups naming `playlistId`, for the "this playlist is in use" refusal on delete. */
function usersOfPlaylist(db, playlistId) {
  try {
    return db.prepare(`
      SELECT o.target_type, o.target_id, COALESCE(d.name, g.name) AS name
        FROM zone_overrides o
        LEFT JOIN devices d ON o.target_type = 'device' AND d.id = o.target_id
        LEFT JOIN device_groups g ON o.target_type = 'group' AND g.id = o.target_id
       WHERE o.playlist_id = ?
       ORDER BY name`).all(playlistId);
  } catch (_) { return []; }
}

module.exports = {
  TARGETS, forDevice, zoneItems, itemsForDevice, applyToAssignments, refusal, listFor, set, clear,
  devicesForTarget, devicesUsingPlaylist, usersOfPlaylist,
};
