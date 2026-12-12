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

/** The name of the playlist a screen gets for its own main zone (the Simple view's Replace). */
function ownZonePlaylistName(deviceName, zoneName) {
  return `${deviceName || 'Screen'} \u00b7 ${zoneName || 'Main'}`;
}

/**
 * Is `playlistId` this screen's OWN zone playlist, made by the Simple view for `zone` and used by
 * nothing else? Only then may Replace empty it and refill it. A playlist someone chose for the zone
 * in the dashboard, or one another screen, a group or a schedule uses, is never edited.
 */
function isOwnZonePlaylist(db, playlistId, device, zone) {
  const p = db.prepare('SELECT id, name, workspace_id, layout_id FROM playlists WHERE id = ?').get(playlistId);
  if (!p || p.workspace_id !== device.workspace_id || p.layout_id) return false;
  if (p.name !== ownZonePlaylistName(device.name, zone.name)) return false;
  const users = usersOfPlaylist(db, playlistId);
  if (users.some((u) => !(u.target_type === 'device' && u.target_id === device.id))) return false;
  // Any other use makes it shared. A table missing from a bare fixture counts as no use.
  const used = (stmt) => { try { return !!stmt().get(playlistId); } catch (_) { return false; } };
  if (used(() => db.prepare('SELECT 1 FROM devices WHERE playlist_id = ?'))) return false;
  if (used(() => db.prepare('SELECT 1 FROM device_groups WHERE playlist_id = ?'))) return false;
  if (used(() => db.prepare('SELECT 1 FROM schedules WHERE playlist_id = ?'))) return false;
  if (used(() => db.prepare('SELECT 1 FROM playlist_items WHERE child_playlist_id = ?'))) return false;
  if (used(() => db.prepare('SELECT 1 FROM playlist_item_zone_sources WHERE playlist_id = ?'))) return false;
  return true;
}

/**
 * The main zone of the layout this screen plays right now, for the Simple view and the Manager app:
 * "replace the pictures" changes that zone only, through this screen's own zone override, and the
 * other zones (and every other screen on the same playlist) stay as they are.
 *
 * Reads the screen's real payload, so it is the layout the screen actually shows: its playlist's,
 * its own, a schedule's, or a campaign that is one layout. { reason } when there is no such zone:
 * 'wall', 'head_office', 'synced' (a synced group plays group rows only), 'no_layout', 'one_zone'
 * (a single zone is the whole screen: the ordinary Replace is right there).
 */
function mainZoneForDevice(db, deviceId) {
  const device = db.prepare('SELECT id, name, workspace_id, wall_id FROM devices WHERE id = ?').get(deviceId);
  if (!device) return null;
  if (device.wall_id) return { reason: 'wall' };
  try { if (require('./corporate/guard').activeMandateFor(db, device.id)) return { reason: 'head_office' }; } catch (_) { /* no corporate tables */ }
  const p = require('../ws/deviceSocket').buildPlaylistPayloadUnchecked(deviceId, { forecast: true });
  if (!p) return { reason: 'no_layout' };
  if (p.group_sync) return { reason: 'synced' };
  let layoutId = p.layout && p.layout.id;
  let current = null;
  const steps = p.campaign && Array.isArray(p.campaign.steps) ? p.campaign.steps : null;
  if (!layoutId && steps) {
    const one = require('./campaign').singleLayoutStep(p.campaign);
    if (one) layoutId = one.layout_id;
  }
  if (!layoutId) return { reason: 'no_layout' };
  const layout = require('./playlist-layout').loadLayout(db, layoutId);
  if (!layout || layout.zones.length < 2) return { reason: 'one_zone' };
  const main = require('./playlist-layout').mainZone(layout.zones);
  if (steps && !(p.layout && p.layout.id === layoutId)) {
    const step = steps.find((s) => s && s.type === 'layout' && s.layout_id === layoutId);
    current = step && step.zones ? step.zones[main.id] || [] : [];
  } else {
    current = (p.assignments || []).filter((a) => a && a.zone_id === main.id);
  }
  const row = listFor(db, 'device', device.id).find((r) => r.zone_id === main.id) || null;
  return {
    layout_id: layout.id,
    layout_name: layout.name,
    zone: { id: main.id, name: main.name },
    own_name: ownZonePlaylistName(device.name, main.name),
    override: row ? { playlist_id: row.playlist_id, playlist_name: row.playlist_name, own: isOwnZonePlaylist(db, row.playlist_id, device, main) } : null,
    // What the zone plays now, so "add" can start from it: content and widgets only.
    current: current.filter((a) => a && (a.content_id || a.widget_id)).map((a) => ({
      ...(a.content_id ? { content_id: a.content_id } : { widget_id: a.widget_id }),
      ...(a.duration_sec ? { duration_sec: a.duration_sec } : {}),
    })),
  };
}

module.exports = {
  ownZonePlaylistName, isOwnZonePlaylist, mainZoneForDevice,
  TARGETS, forDevice, zoneItems, itemsForDevice, applyToAssignments, refusal, listFor, set, clear,
  devicesForTarget, devicesUsingPlaylist, usersOfPlaylist,
};
