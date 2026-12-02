'use strict';

/*
 * Smart playlists: a playlist whose items are chosen by rules over the content library (tags,
 * key=value meta, type, folder, name, "on this day") instead of being added by hand.
 *
 * ⚠️ RESOLVED AT PUBLISH, LIKE NESTING. buildSnapshotItems() asks this module for the matching
 * content and turns it into ordinary snapshot items, so NO PLAYER LEARNS WHAT A RULE IS: offline
 * pinning, the structural fingerprint and every player build keep working unchanged. A screen only
 * ever sees a flat list.
 *
 * Keeping it fresh is the server's job. When content changes, the published smart playlists of that
 * workspace are republished (refreshSmartPlaylists). publishPlaylist() is change-triggered, so a
 * content edit that does not alter a playlist's matches writes nothing and restarts no screen.
 *
 * ⚠️ WORKSPACE-SCOPED, STRICTLY. A rule is a query, and a query that forgot its scope would put
 * another tenant's content on this tenant's screens. Content with workspace_id NULL (legacy rows) is
 * matched only for a playlist that itself has no workspace, and only for the same owner.
 */

const { parseTags, parseMeta } = require('./content-tags');
const { resolveItemDuration } = require('./item-duration');

const FIELDS = ['tag', 'meta', 'type', 'folder', 'name', 'date'];
const TYPES = ['image', 'video', 'audio', 'stream', 'youtube', 'web', 'other'];
const SORTS = ['name', 'newest', 'oldest'];
// #1004: what an "On this day" playlist plays on a day nothing matches. 'others' = the same rules
// without the date rule; 'folder' = everything in one folder (an album) and its subfolders.
const FALLBACKS = ['none', 'others', 'folder'];
const MAX_RULES = 20;
const MAX_LIMIT = 500;
const DEFAULT_LIMIT = 200;
const DEFAULT_IMAGE_SEC = 10;

const OPS = {
  tag:    ['has', 'lacks'],
  meta:   ['eq', 'neq', 'contains', 'exists', 'missing'],
  type:   ['is', 'not'],
  folder: ['in', 'not_in'],
  name:   ['contains', 'not_contains'],
  // #1004 (lib/on-this-day.js): photos and videos from today's month and day in earlier years, by
  // capture date where the library has one (else upload date), or by upload date only.
  date:   ['on_this_day', 'uploaded_on_this_day'],
};

// The operator's zone name when it is a real IANA zone, else null. NOT canonicalised: ICU would
// turn Asia/Kolkata into Asia/Calcutta (and Europe/Kyiv into Europe/Kiev), a name the operator
// never chose. Only the letter case is fixed ('europe/berlin' -> 'Europe/Berlin'), when ICU's name
// is the same one. Raw UTC offsets ('+05:00') are not zones here.
function validZone(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 64 || /^[+-]/.test(tz)) return null;
  const { isRealTimezone } = require('./device-timezone');
  if (!isRealTimezone(tz)) return null;
  try {
    const c = new Intl.DateTimeFormat('en', { timeZone: tz }).resolvedOptions().timeZone;
    return typeof c === 'string' && c.toLowerCase() === tz.toLowerCase() ? c : tz;
  } catch (_) { return null; }
}

function str(v, max) {
  return v == null ? '' : String(v).trim().slice(0, max);
}

/**
 * Validate and canonicalise a rule set. Returns the clean object, null to clear (turn the playlist
 * back into a normal one), or false when it is unusable. A rule set with no rules is refused rather
 * than read as "match everything": dumping a whole library onto lobby screens is the kind of mistake
 * that should take a deliberate rule, not an empty form.
 */
function normalizeRules(v) {
  if (v === null || v === '') return null;
  let obj = v;
  if (typeof v === 'string') { try { obj = JSON.parse(v); } catch { return false; } }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  if (!Array.isArray(obj.rules) || !obj.rules.length || obj.rules.length > MAX_RULES) return false;

  const rules = [];
  for (const r of obj.rules) {
    if (!r || typeof r !== 'object') return false;
    const field = r.field;
    if (!FIELDS.includes(field)) return false;
    const op = r.op;
    if (!OPS[field].includes(op)) return false;
    const out = { field, op };
    if (field === 'meta') {
      out.key = str(r.key, 40);
      if (!out.key) return false;
      if (op !== 'exists' && op !== 'missing') out.value = str(r.value, 200);
    } else if (field === 'type') {
      out.value = str(r.value, 20).toLowerCase();
      if (!TYPES.includes(out.value)) return false;
    } else if (field === 'date') {
      // No value: the date is today's, wherever the playlist is evaluated.
    } else if (field === 'tag') {
      out.value = str(r.value, 40).toLowerCase();
      if (!out.value) return false;
    } else {
      out.value = str(r.value, 200);
      if (!out.value) return false;
    }
    rules.push(out);
  }

  const match = obj.match === 'any' ? 'any' : 'all';
  const sort = SORTS.includes(obj.sort) ? obj.sort : 'name';
  let limit = Number(obj.limit);
  limit = Number.isFinite(limit) && limit >= 1 ? Math.min(MAX_LIMIT, Math.floor(limit)) : DEFAULT_LIMIT;
  let imageSec = Number(obj.image_duration);
  imageSec = Number.isFinite(imageSec) && imageSec >= 1 ? Math.min(86400, Math.floor(imageSec)) : DEFAULT_IMAGE_SEC;
  const out = { match, rules, sort, limit, image_duration: imageSec };
  // The date options exist only on a rule set with a date rule, so every rule set saved before
  // #1004 normalises to exactly the JSON it always did (a changed string would read as an edit).
  if (rules.some((r) => r.field === 'date')) {
    // '' = automatic: the playlist's screens' zone (lib/on-this-day.js evaluationZone).
    let tz = '';
    if (obj.timezone != null && obj.timezone !== '') {
      tz = validZone(String(obj.timezone).trim());
      if (!tz) return false;
    }
    const fallback = FALLBACKS.includes(obj.fallback) ? obj.fallback : 'none';
    out.timezone = tz;
    out.fallback = fallback;
    if (fallback === 'others' && !rules.some((r) => r.field !== 'date')) return false;
    if (fallback === 'folder') {
      out.fallback_folder = str(obj.fallback_folder, 64);
      if (!out.fallback_folder) return false;
    }
  }
  return out;
}

function parseRules(raw) {
  if (!raw) return null;
  const n = normalizeRules(raw);
  return n || null;
}

function contentType(c) {
  const m = String(c.mime_type || '').toLowerCase();
  if (m === 'video/youtube') return 'youtube';
  if (m === 'video/hls' || m === 'video/rtsp' || m === 'video/hdmi-in') return 'stream';
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  if (m === 'text/html' || c.bundle_entry) return 'web';
  return 'other';
}

function ruleMatches(rule, c, tags, meta, ctx) {
  switch (rule.field) {
    case 'tag': {
      const has = tags.some((t) => String(t).toLowerCase() === rule.value);
      return rule.op === 'has' ? has : !has;
    }
    case 'meta': {
      const present = Object.prototype.hasOwnProperty.call(meta, rule.key);
      if (rule.op === 'exists') return present;
      if (rule.op === 'missing') return !present;
      const val = present ? String(meta[rule.key]).toLowerCase() : '';
      const want = String(rule.value || '').toLowerCase();
      if (rule.op === 'eq') return present && val === want;
      if (rule.op === 'neq') return !present || val !== want;
      return present && val.includes(want);   // contains
    }
    case 'type': {
      const is = contentType(c) === rule.value;
      return rule.op === 'is' ? is : !is;
    }
    case 'folder': {
      // "In folder X" includes X's subfolders, the way the content library shows them.
      const set = ctx && ctx.folderSets && ctx.folderSets.get(rule.value);
      const inIt = set ? set.has(c.folder_id) : c.folder_id === rule.value;
      return rule.op === 'in' ? inIt : !inIt;
    }
    case 'name': {
      const hit = String(c.filename || '').toLowerCase().includes(String(rule.value).toLowerCase());
      return rule.op === 'contains' ? hit : !hit;
    }
    case 'date': {
      // Photos and videos only: an "On this day" wall is memories, not last year's menu board.
      const ty = contentType(c);
      if ((ty !== 'image' && ty !== 'video') || !ctx || typeof ctx.onThisDay !== 'function') return false;
      const hit = ctx.onThisDay(c, rule.op);
      if (hit && ctx.memories) ctx.memories.set(c.id, hit);
      return !!hit;
    }
    default:
      return false;
  }
}

/** Does one content row satisfy the rule set? Pure; exported for tests and the editor preview. */
function contentMatches(rules, c, ctx) {
  if (!rules || !rules.rules || !rules.rules.length) return false;
  const tags = parseTags(c.tags);
  const meta = parseMeta(c.meta) || {};
  const results = rules.rules.map((r) => ruleMatches(r, c, tags, meta, ctx));
  return rules.match === 'any' ? results.some(Boolean) : results.every(Boolean);
}

function sortRows(rows, sort) {
  const name = (r) => String(r.filename || '');
  const cmp = {
    name:   (a, b) => name(a).localeCompare(name(b), undefined, { numeric: true, sensitivity: 'base' }) || String(a.id).localeCompare(String(b.id)),
    newest: (a, b) => (Number(b.created_at) || 0) - (Number(a.created_at) || 0) || String(a.id).localeCompare(String(b.id)),
    oldest: (a, b) => (Number(a.created_at) || 0) - (Number(b.created_at) || 0) || String(a.id).localeCompare(String(b.id)),
  }[sort] || null;
  return cmp ? rows.sort(cmp) : rows;
}

// Each folder a rule names, mapped to itself plus every folder below it.
function folderSetsFor(db, playlist, rules) {
  const wanted = [...new Set(rules.rules.filter((r) => r.field === 'folder').map((r) => r.value)
    .concat(rules.fallback === 'folder' && rules.fallback_folder ? [rules.fallback_folder] : []))];
  const sets = new Map();
  if (!wanted.length) return sets;
  let rows = [];
  try {
    rows = playlist.workspace_id
      ? db.prepare('SELECT id, parent_id FROM content_folders WHERE workspace_id = ?').all(playlist.workspace_id)
      : [];
  } catch (_) { rows = []; }
  const kids = new Map();
  for (const f of rows) {
    if (!kids.has(f.parent_id)) kids.set(f.parent_id, []);
    kids.get(f.parent_id).push(f.id);
  }
  for (const root of wanted) {
    const set = new Set([root]);
    const stack = [root];
    while (stack.length) {
      for (const k of kids.get(stack.pop()) || []) if (!set.has(k)) { set.add(k); stack.push(k); }
    }
    sets.set(root, set);
  }
  return sets;
}

/**
 * The content rows a playlist's rules select right now: playable (active, unexpired), in the
 * playlist's own workspace, sorted and capped. Returns [] for a playlist without rules.
 */
// One refresh resolves every smart playlist of a workspace back to back; they share one read of the
// workspace's content instead of each re-reading (and re-parsing) the whole library.
let contentCache = null;

function playableRows(db, playlist) {
  const key = playlist.workspace_id ? `w:${playlist.workspace_id}` : `u:${playlist.user_id}`;
  if (contentCache && contentCache.has(key)) return contentCache.get(key);
  // ⚠️ A content request's file waiting for a decision is never selected, even if something switched
  // it on (lib/content-requests.js creates it inactive): approval is always explicit, and a smart
  // refresh in a workspace without require_approval would put it straight on screens. Requests
  // always carry a workspace, so the user-scoped branch has none to exclude.
  const rows = playlist.workspace_id
    ? db.prepare(`SELECT * FROM content WHERE workspace_id = ?
                    AND COALESCE(is_active, 1) = 1
                    AND (expires_at IS NULL OR expires_at > strftime('%s','now'))
                    AND NOT EXISTS (SELECT 1 FROM content_requests cr
                                     WHERE cr.workspace_id = content.workspace_id AND cr.status = 'pending' AND cr.content_id = content.id)`).all(playlist.workspace_id)
    : db.prepare(`SELECT * FROM content WHERE workspace_id IS NULL AND user_id = ?
                    AND COALESCE(is_active, 1) = 1
                    AND (expires_at IS NULL OR expires_at > strftime('%s','now'))`).all(playlist.user_id);
  if (contentCache) contentCache.set(key, rows);
  return rows;
}

// Screen zones per workspace, shared by every date playlist of one refresh (lib/on-this-day.js).
let zoneCache = null;
// The zone each date playlist was evaluated in during the current refresh (playlist id -> zone),
// and the union kept from the last ones: what the midnight timer aims at (armMidnight below). It
// is a by-product of the refresh, so arming the timer costs no query of its own.
let refreshZones = null;
let armedZones = new Map();

const hasDateRule = (rules) => !!(rules && Array.isArray(rules.rules) && rules.rules.some((r) => r.field === 'date'));
// A stored smart_rules string with a date rule. The substring test first: normalizeRules writes
// compact JSON, so a rule set without it cannot hold one, and most are never parsed here.
const isDateRules = (raw) => typeof raw === 'string' && raw.includes('"field":"date"') && hasDateRule(parseRules(raw));
// Candidates only (the same substring); isDateRules decides.
const DATE_PLAYLISTS_SQL = `SELECT id, workspace_id, smart_rules FROM playlists WHERE smart_rules LIKE '%"field":"date"%' ORDER BY id`;

/**
 * What a rule set selects right now, with the "On this day" context when it has a date rule:
 *   { rows, onThisDay: null | { date: 'YYYY-MM-DD', zone, zone_source, zones, fallback_used },
 *     memories: Map(content id -> { year, source: 'taken'|'uploaded' }) }
 * `opts.now` (ms) fixes the clock, for tests and the editor.
 */
function resolveMatches(db, playlist, rulesOverride, opts = {}) {
  const rules = rulesOverride || parseRules(playlist && playlist.smart_rules);
  if (!rules) return { rows: [], onThisDay: null, memories: new Map() };
  const rows = playableRows(db, playlist);
  const ctx = { folderSets: folderSetsFor(db, playlist, rules) };
  let info = null;
  if (hasDateRule(rules)) {
    const otd = require('./on-this-day');
    const z = otd.evaluationZone(db, playlist, rules, opts.zoneCache || zoneCache);
    if (refreshZones && playlist && playlist.id) refreshZones.set(playlist.id, z.zone);
    ctx.onThisDay = otd.makeMatcher(z.zone, opts.now);
    ctx.memories = new Map();
    const d = ctx.onThisDay.day;
    info = {
      date: `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`,
      zone: z.zone, zone_source: z.source, zones: z.zones, fallback_used: null,
    };
  }
  let hits = rows.filter((c) => contentMatches(rules, c, ctx));
  if (!hits.length && info && rules.fallback === 'others') {
    const rest = { ...rules, rules: rules.rules.filter((r) => r.field !== 'date') };
    hits = rest.rules.length ? rows.filter((c) => contentMatches(rest, c, ctx)) : [];
    info.fallback_used = 'others';
  } else if (!hits.length && info && rules.fallback === 'folder') {
    const set = ctx.folderSets.get(rules.fallback_folder) || new Set([rules.fallback_folder]);
    hits = rows.filter((c) => c.folder_id && set.has(c.folder_id));
    info.fallback_used = 'folder';
  }
  return { rows: sortRows(hits, rules.sort).slice(0, rules.limit), onThisDay: info, memories: ctx.memories || new Map() };
}

function matchContent(db, playlist, rulesOverride, opts) {
  return resolveMatches(db, playlist, rulesOverride, opts).rows;
}

/**
 * Snapshot items for a smart playlist, the same shape buildSnapshotItems() produces from
 * playlist_items rows, so the rest of the publish path cannot tell the difference.
 */
function snapshotItems(db, playlist) {
  const rules = parseRules(playlist && playlist.smart_rules);
  if (!rules) return [];
  return matchContent(db, playlist, rules).map((c, i) => {
    const it = {
      content_id: c.id,
      widget_id: null,
      child_playlist_id: null,
      zone_id: null,
      sort_order: i,
      // Images get the playlist's image duration; video keeps its own probed length, so a clip is
      // never cut short or left on a black frame.
      duration_sec: contentType(c) === 'image' ? rules.image_duration : resolveItemDuration(null, c),
      muted: 0,
      filename: c.filename,
      mime_type: c.mime_type,
      filepath: c.filepath,
      file_size: c.file_size,
      content_duration: c.duration_sec,
      remote_url: c.remote_url,
      unstable_connection: c.unstable_connection,
      ...(Number(c.tls_self_signed) === 1 && c.mime_type === 'video/rtsp' ? { tls_self_signed: 1 } : {}),
      ...(c.fisheye && require('./remote-url').LIVE_MIMES.includes(c.mime_type) && require('./fisheye').normalize(c.fisheye)
        ? { fisheye: require('./fisheye').normalize(c.fisheye) } : {}),
      captions_enabled: c.captions_enabled,
      captions_lang: c.captions_lang,
      subtitle_url: c.subtitle_url,
      subtitle_lang: c.subtitle_lang,
      widget_name: null,
      widget_type: null,
      widget_config: null,
      widget_rev: null,
    };
    const tags = parseTags(c.tags);
    if (tags.length) it.tags = tags;
    const meta = parseMeta(c.meta);
    if (meta && Object.keys(meta).length) it.meta = meta;
    return it;
  });
}

/*
 * Re-resolve smart playlists after content changed, and put the result live.
 *
 * ⚠️ EVERY GENUINE CHANGE RESTARTS SCREENS AT ITEM 1 (the player fingerprint is structural), so the
 * refresh is a TRAILING debounce: it waits for content writes to go quiet, so an operator tagging
 * twenty items one by one restarts the screens once, not twenty times. MAX_WAIT bounds it, so a
 * steady trickle of writes still lands.
 *
 * What gets republished:
 *   - every PUBLISHED smart playlist in the workspace, and
 *   - the published PARENTS of a smart playlist that was never published itself. A parent flattens
 *     its children's live state, so a draft smart child is on screens through its parent and must
 *     keep that copy current.
 * A draft smart playlist on its own is left alone: nothing of it is live.
 *
 * ⚠️ APPROVAL-GATED workspaces publish only what someone approved, so there an automatic refresh
 * may only REMOVE items (expired, deactivated, deleted, untagged content must come off screens; the
 * #157 sweep does the same for ordinary playlists). A refresh that would ADD anything waits for a
 * normal approved release.
 *
 * ⚠️ LOCAL ROWS ONLY. A workspace copied from another node (scale-out) is the primary's to publish;
 * a replica that republished it would fight the primary's snapshot on every sweep.
 */
const pending = new Map();
const QUIET_MS = 10 * 1000;
const MAX_WAIT_MS = 60 * 1000;

function contentIdsOf(snapshotJson) {
  try { return new Set((JSON.parse(snapshotJson || '[]') || []).map((i) => i && i.content_id).filter(Boolean)); }
  catch (_) { return null; }
}

function refreshNow(db, publish, workspaceId, opts = {}) {
  const { LOCAL_ROWS_SQL } = require('./replica-proxy');
  const policy = require('./release-policy');
  // `released`: in an approval workspace a non-smart target (a parent) is judged on its released rows,
  // as its republish will build it (routes/playlists.js systemRepublishMode): an unreviewed row in it
  // is not an "addition" that holds back a removal. A published smart playlist builds as always.
  const build = opts.build || ((id) => require('../routes/playlists').buildSnapshotItems(id, 0, null, { released: true }));
  const scope = workspaceId ? ' AND p.workspace_id = ?' : '';
  const args = workspaceId ? [workspaceId] : [];

  // opts.only (Set of smart playlist ids): the midnight run (#1004) refreshes just the date
  // playlists, a few at a time, rather than every smart playlist of every workspace at once.
  const only = opts.only instanceof Set ? opts.only : null;
  // opts.skipDate: the regular sweep while the midnight run is working through the date playlists
  // in batches. Re-resolving them all here at once would undo the batching.
  const skipDate = !!opts.skipDate;
  // The date playlists, and the parents that republish on behalf of a draft date child (such a
  // parent waits for the midnight run too, even if it also nests another draft smart child).
  const skipIds = new Set();
  const skipParents = new Set();
  if (skipDate) {
    for (const r of db.prepare(DATE_PLAYLISTS_SQL).all()) if (isDateRules(r.smart_rules)) skipIds.add(r.id);
    const parentsOf = db.prepare('SELECT DISTINCT playlist_id FROM playlist_items WHERE child_playlist_id = ?');
    for (const id of skipIds) for (const r of parentsOf.all(id)) skipParents.add(r.playlist_id);
  }
  let onlyParents = null;
  if (only) {
    onlyParents = new Set();
    const parentsOf = db.prepare('SELECT DISTINCT playlist_id FROM playlist_items WHERE child_playlist_id = ?');
    for (const id of only) for (const r of parentsOf.all(id)) onlyParents.add(r.playlist_id);
  }
  const targets = new Map();   // playlist id -> workspace id
  for (const r of db.prepare(`SELECT p.id, p.workspace_id FROM playlists p
                               WHERE p.smart_rules IS NOT NULL AND p.status = 'published'
                                 AND ${LOCAL_ROWS_SQL('p')}${scope}`).all(...args)) {
    if (only && !only.has(r.id)) continue;
    if (skipDate && skipIds.has(r.id)) continue;
    targets.set(r.id, r.workspace_id);
  }
  for (const r of db.prepare(`SELECT DISTINCT parent.id, parent.workspace_id
                                FROM playlists p
                                JOIN playlist_items pi ON pi.child_playlist_id = p.id
                                JOIN playlists parent ON parent.id = pi.playlist_id
                               WHERE p.smart_rules IS NOT NULL AND p.status != 'published'
                                 AND parent.status = 'published'
                                 AND ${LOCAL_ROWS_SQL('p')}${scope}`).all(...args)) {
    if (onlyParents && !onlyParents.has(r.id)) continue;
    if (skipDate && skipParents.has(r.id)) continue;
    targets.set(r.id, r.workspace_id);
  }

  const gated = new Map();
  // One `seen` for the whole refresh: two smart children of one parent republish that parent ONCE
  // (the first republish already flattens both children's live state).
  const seen = new Set();
  let changed = 0;
  contentCache = new Map();
  zoneCache = new Map();
  refreshZones = new Map();
  // Only a full sweep sees every date playlist, so only it may replace the remembered zones; any
  // narrower refresh adds to them. A zone left over from a deleted playlist costs at most one
  // early midnight run that publishes nothing (publishPlaylist is change-triggered).
  const fullSweep = !workspaceId && !only && !skipDate;
  let completed = false;
  try {
    for (const [id, ws] of targets) {
      if (seen.has(id)) continue;
      if (!gated.has(ws)) gated.set(ws, !!(ws && policy.approvalRequired(db, ws)));
      if (gated.get(ws)) {
        const row = db.prepare('SELECT published_snapshot FROM playlists WHERE id = ?').get(id);
        const before = contentIdsOf(row && row.published_snapshot);
        const after = new Set(build(id).map((i) => i && i.content_id).filter(Boolean));
        const addsSomething = !before || [...after].some((cid) => !before.has(cid));
        if (addsSomething) continue;
      }
      seen.add(id);
      // As system: a rule-driven refresh is bookkeeping, not the act of whoever's upload set it off.
      // A smart playlist inside a corporate one must refresh even when a non-author's upload in the
      // head office workspace triggered it (lib/corporate/actor.js).
      try { if (require('./corporate/actor').runAsSystem(() => publish(id, seen)).changed) changed++; } catch (e) { console.warn(`[smart-playlist] refresh ${id} failed: ${e && e.message}`); }
    }
    completed = true;
  } finally {
    contentCache = null;
    zoneCache = null;
    const seenZones = refreshZones;
    refreshZones = null;
    armedZones = fullSweep && completed ? seenZones : new Map([...armedZones, ...seenZones]);
  }
  return { checked: targets.size, changed };
}

function scheduleRefresh(db, publish, workspaceId) {
  const key = workspaceId || '*';
  const now = Date.now();
  const entry = pending.get(key) || { first: now, timer: null };
  if (entry.timer) clearTimeout(entry.timer);
  const wait = Math.max(0, Math.min(QUIET_MS, entry.first + MAX_WAIT_MS - now));
  entry.timer = setTimeout(require('./corporate/actor').bindSystem(() => {
    pending.delete(key);
    try { refreshNow(db, publish, workspaceId); } catch (e) { console.warn(`[smart-playlist] refresh failed: ${e && e.message}`); }
  }), wait);
  if (entry.timer.unref) entry.timer.unref();
  pending.set(key, entry);
}

// Wiring for the live server: server.js hands over the socket server once, and every content write
// path calls notifyContentChanged(workspaceId). Both are no-ops until start() has run (tests, CLI).
let liveIo = null;
let started = false;

function defaultPublish(id, seen) {
  return require('../routes/playlists').publishPlaylist(id, liveIo, seen);
}

function notifyContentChanged(workspaceId) {
  if (!started) return;
  try { scheduleRefresh(require('../db/database').db, defaultPublish, workspaceId || null); } catch (_) { /* never fail a content write */ }
}

/*
 * #1004: "On this day" playlists change at local midnight. The 5-minute sweep below would catch
 * that within five minutes on its own; this timer makes it punctual without any per-minute work.
 *
 * ONE timer for the whole server, armed for the earliest next local midnight among the zones the
 * date playlists were evaluated in by the last refresh (armedZones), re-armed after every sweep so
 * new playlists and changed screen zones are picked up. ⚠️ ARMING RUNS NO QUERY: the zones are a
 * by-product of the sweep that just ran, so the re-arm costs one nextLocalMidnight per distinct
 * zone (a few Intl calls each), however many date playlists and screens there are. Until the first
 * sweep after boot there are no zones and no timer; that sweep (within five minutes) arms it.
 *
 * When it fires, only date playlists are re-resolved, MIDNIGHT_BATCH at a time with a pause
 * between batches, so a thousand family walls in one zone do not all republish (and send every
 * screen to fetch new photos) in the same second. The regular sweep leaves date playlists alone
 * while that runs (skipDate). publishPlaylist is change-triggered: a playlist whose zone has not
 * reached midnight yet produces the same snapshot and writes nothing, so firing for the earliest
 * zone is harmless to the others.
 */
const MIDNIGHT_BATCH = 20;
const MIDNIGHT_PAUSE_MS = 1000;
const MIDNIGHT_JITTER_MS = 20 * 1000;
let midnightTimer = null;
let midnightRunning = false;

// Every LOCAL playlist with a date rule (a copied workspace is the primary's to publish; refreshNow
// leaves it out too). Read once per midnight run, not per sweep.
function datePlaylists(db) {
  const copied = new Set(db.prepare('SELECT id FROM workspaces WHERE origin_node_id IS NOT NULL').all().map((w) => w.id));
  return db.prepare(DATE_PLAYLISTS_SQL).all()
    .filter((r) => !(r.workspace_id && copied.has(r.workspace_id)) && isDateRules(r.smart_rules));
}

/** ms until the earliest next local midnight among `zones` (default: the last refresh's), or null. */
function nextMidnightDelay(nowMs = Date.now(), zones = armedZones.values()) {
  const otd = require('./on-this-day');
  let next = Infinity;
  for (const z of new Set(zones)) next = Math.min(next, otd.nextLocalMidnight(z, nowMs));
  return Number.isFinite(next) ? Math.max(0, next - nowMs) : null;
}

async function midnightRun(db, publish) {
  if (midnightRunning) return;
  midnightRunning = true;
  try {
    const ids = datePlaylists(db).map((p) => p.id);
    for (let i = 0; i < ids.length; i += MIDNIGHT_BATCH) {
      if (i) await new Promise((r) => { const t = setTimeout(r, MIDNIGHT_PAUSE_MS); if (t.unref) t.unref(); });
      try { refreshNow(db, publish, null, { only: new Set(ids.slice(i, i + MIDNIGHT_BATCH)) }); } catch (e) { console.warn(`[smart-playlist] midnight refresh failed: ${e && e.message}`); }
    }
  } finally {
    midnightRunning = false;
  }
}

function armMidnight() {
  if (midnightTimer) { clearTimeout(midnightTimer); midnightTimer = null; }
  let delay = null;
  try { delay = nextMidnightDelay(); } catch (e) { delay = null; }
  if (delay == null) return;
  // A few seconds past midnight (never before it), spread so two servers do not move in lockstep.
  const wait = delay + 2000 + require('crypto').randomInt(MIDNIGHT_JITTER_MS);
  midnightTimer = setTimeout(require('./corporate/actor').bindSystem(() => {
    midnightTimer = null;
    midnightRun(require('../db/database').db, defaultPublish).finally(armMidnight);
  }), wait);
  if (midnightTimer.unref) midnightTimer.unref();
}

/** The regular sweep: every smart playlist, except date ones while the midnight run has them. */
function sweep(db, publish) {
  try { refreshNow(db, publish, null, { skipDate: midnightRunning }); } catch (e) { console.warn(`[smart-playlist] sweep failed: ${e && e.message}`); }
  if (!midnightRunning) armMidnight();
}

const SWEEP_MS = 5 * 60 * 1000;
function start(io) {
  liveIo = io || null;
  if (started) return;
  started = true;
  // Backstop for a write path that forgot to notify (an import, a mesh sync, a direct DB fix-up).
  // publishPlaylist is change-triggered, so a sweep that finds nothing new writes nothing.
  const t = setInterval(() => sweep(require('../db/database').db, defaultPublish), SWEEP_MS);
  if (t.unref) t.unref();
}

// Every route that adds a hand-made item calls this first. An item added to a smart playlist is
// stored, answered 201, and never plays, because the snapshot comes from the rules.
const SMART_ADD_ERROR = 'This is a smart playlist: its items come from its rules. Change the rules, or tag the content so it matches.';
function smartAddError(db, playlistId) {
  if (!playlistId) return null;
  try {
    const r = db.prepare('SELECT smart_rules FROM playlists WHERE id = ?').get(playlistId);
    return r && r.smart_rules ? SMART_ADD_ERROR : null;
  } catch (_) { return null; }
}

module.exports = {
  smartAddError, SMART_ADD_ERROR,
  normalizeRules, parseRules, contentMatches, contentType, matchContent, resolveMatches, snapshotItems,
  refreshNow, scheduleRefresh, notifyContentChanged, start, FIELDS, TYPES, OPS, MAX_LIMIT, FALLBACKS,
  nextMidnightDelay, midnightRun, sweep,
};
