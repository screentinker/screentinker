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

// The content columns each sort reads (sortRows below; ties break on the id, which never changes).
// #1192 ungrantedSmartChange treats a change to one of them as a change to the playlist's order and
// to which items its limit keeps. A new sort goes here too.
const SORT_COLUMNS = Object.freeze({ name: ['filename'], newest: ['created_at'], oldest: ['created_at'] });

function sortRows(rows, sort) {
  const name = (r) => String(r.filename || '');
  const cmp = {
    name:   (a, b) => name(a).localeCompare(name(b), undefined, { numeric: true, sensitivity: 'base' }) || String(a.id).localeCompare(String(b.id)),
    newest: (a, b) => (Number(b.created_at) || 0) - (Number(a.created_at) || 0) || String(a.id).localeCompare(String(b.id)),
    oldest: (a, b) => (Number(a.created_at) || 0) - (Number(b.created_at) || 0) || String(a.id).localeCompare(String(b.id)),
  }[sort] || null;
  return cmp ? rows.sort(cmp) : rows;
}

// Each folder a rule names, mapped to itself plus every folder below it. `tree` (rows of
// { id, parent_id }) overrides the workspace's folders, to ask "as it would be after a move".
function folderSetsFor(db, playlist, rules, tree = null) {
  const wanted = [...new Set(rules.rules.filter((r) => r.field === 'folder').map((r) => r.value)
    .concat(rules.fallback === 'folder' && rules.fallback_folder ? [rules.fallback_folder] : []))];
  const sets = new Map();
  if (!wanted.length) return sets;
  let rows = [];
  if (tree) rows = tree;
  else {
    try {
      rows = playlist.workspace_id
        ? db.prepare('SELECT id, parent_id FROM content_folders WHERE workspace_id = ?').all(playlist.workspace_id)
        : [];
    } catch (_) { rows = []; }
  }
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

/*
 * #1192 scoped roles (lib/resource-scope.js, docs/scoped-roles.md): would this change alter what a
 * smart playlist OUTSIDE the person's scope selects? A scoped person may not use an item's tags, meta,
 * name, type, capture date, folder, expiry or activation, the folder tree, or adding or deleting the
 * item, to put an item into such a playlist or take it out of one.
 *   scope    the person's scope in the workspace (scope.workspaceId, scope.playlists)
 *   pairs    [{ before, after }]: content rows, and the same rows with the change applied. A null
 *            before is a new item, a null after a deleted one.
 *   reparent { id, parent_id }: the folder tree as it would be after moving that folder (folder rules
 *            and a folder fallback match subtrees)
 * Both the draft rules and the released ones count. Fail closed: a date rule counts as matching, and a
 * changed capture date under a date rule counts as a change. An expiry or activation change of an
 * item that matches the rules before or after counts as a change, now or later (expiry is a time in
 * the future). So does a change to a column the playlist sorts by (SORT_COLUMNS) of an item it
 * matches: it moves the item, and with a limit can push another out. Fallbacks (the same rules
 * without the date, or a folder) are compared too.
 */
function ungrantedSmartChange(db, scope, pairs, { reparent = null } = {}) {
  if (!scope || !pairs.length) return false;
  let smart;
  try {
    smart = db.prepare(`SELECT id, workspace_id, user_id, smart_rules, published_smart_rules FROM playlists
                         WHERE workspace_id = ? AND (smart_rules IS NOT NULL OR published_smart_rules IS NOT NULL)`).all(scope.workspaceId);
  } catch (_) { return true; }   // fail closed
  smart = smart.filter((pl) => !scope.playlists.has(pl.id));
  if (!smart.length) return false;
  const tree = db.prepare('SELECT id, parent_id FROM content_folders WHERE workspace_id = ?').all(scope.workspaceId);
  const afterTree = reparent ? tree.map((f) => (f.id === reparent.id ? { ...f, parent_id: reparent.parent_id } : f)) : tree;
  const taken = (c) => (c && c.taken_at ? String(c.taken_at) : '');
  const live = (c) => (c ? `${c.expires_at == null || c.expires_at === '' ? '' : Number(c.expires_at)}|${c.is_active == null ? 1 : Number(c.is_active)}` : '');
  const testsFor = (pl, rules, t) => {
    const ctx = { folderSets: folderSetsFor(db, pl, rules, t), onThisDay: () => true };
    // A missing row (an item not created yet, or deleted) matches nothing.
    const tests = [(c) => !!c && contentMatches(rules, c, ctx)];
    if (rules.fallback === 'others') {
      const rest = { ...rules, rules: rules.rules.filter((r) => r.field !== 'date') };
      if (rest.rules.length) tests.push((c) => !!c && contentMatches(rest, c, ctx));
    }
    if (rules.fallback === 'folder' && rules.fallback_folder) {
      const set = ctx.folderSets.get(rules.fallback_folder) || new Set([rules.fallback_folder]);
      tests.push((c) => !!c && set.has(c.folder_id));
    }
    return tests;
  };
  for (const pl of smart) {
    for (const raw of [pl.smart_rules, pl.published_smart_rules]) {
      const rules = raw ? parseRules(raw) : null;
      if (!rules) continue;
      const before = testsFor(pl, rules, tree);
      const after = reparent ? testsFor(pl, rules, afterTree) : before;
      const dated = hasDateRule(rules);
      for (const p of pairs) {
        if (!p.before && !p.after) continue;
        const was = before.map((t) => t(p.before));
        const now = after.map((t) => t(p.after));
        if (was.some((m, i) => m !== now[i])) return true;
        const matches = was.some(Boolean) || now.some(Boolean);
        if (matches && p.before && p.after && dated && taken(p.before) !== taken(p.after)) return true;
        if (matches && p.before && p.after && live(p.before) !== live(p.after)) return true;
        const cols = SORT_COLUMNS[rules.sort] || SORT_COLUMNS.name;
        if (matches && p.before && p.after && cols.some((col) => String(p.before[col] ?? '') !== String(p.after[col] ?? ''))) return true;
      }
    }
  }
  return false;
}

/*
 * #1192: THE entry point for judging a scoped person's change to content (the one other modules use;
 * ungrantedSmartChange stays private to this file). An item can have two views: the LIVE row, which
 * smart playlists select from now, and, in a workspace that requires review, the row as its pending
 * draft (draft_json) would make it once an admin publishes it. A change is refused when it changes
 * what an ungranted smart playlist selects in EITHER view, so neither can hide a change in the other
 * (a pending type draft must not mask a live tag change, and the reverse).
 *   changes  [{ row, live, draft, gone }]
 *            row    the content row as it is now; null for a new item (then `live` is the new row)
 *            live   fields written to the live row now
 *            draft  fields written to the draft (a playback change under review)
 *            gone   the item is being deleted
 *   opts     { reparent } as ungrantedSmartChange (a folder move)
 */
function draftOf(row) {
  if (!row || !row.draft_json) return null;
  try {
    const d = JSON.parse(row.draft_json);
    return d && typeof d === 'object' && !Array.isArray(d) ? d : null;
  } catch (_) { return null; }
}
function ungrantedContentChange(db, scope, changes, opts = {}) {
  if (!scope) return false;
  const pairs = [];
  for (const ch of changes || []) {
    const live = ch.live || {};
    const draft = ch.draft || {};
    if (!ch.row) { pairs.push({ before: null, after: live }); continue; }
    pairs.push({ before: ch.row, after: ch.gone ? null : { ...ch.row, ...live } });
    const pending = draftOf(ch.row);
    if (pending || Object.keys(draft).length) {
      const base = { ...ch.row, ...(pending || {}) };
      pairs.push({ before: base, after: ch.gone ? null : { ...base, ...live, ...draft } });
    }
  }
  return ungrantedSmartChange(db, scope, pairs, opts);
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
/*
 * A stored rule set whose matches are decided by the day: it has a date rule and every match must
 * satisfy one (match 'all', or nothing but date rules). Only such a playlist's daily change is
 * treated as live data under approval (dateRefreshSkipsApproval, revisions.hashState,
 * release-policy depsOf). With match 'any' and another rule, the date is not a constraint: a tag
 * or folder rule alone would put content on screens, so that playlist is an ordinary smart one.
 */
function changesDaily(raw) {
  if (!isDateRules(raw)) return false;
  const r = parseRules(raw);
  return r.match === 'all' || r.rules.every((x) => x.field === 'date');
}
// Candidates only (the same substring); isDateRules decides.
const DATE_PLAYLISTS_SQL = `SELECT id, workspace_id, smart_rules FROM playlists WHERE smart_rules LIKE '%"field":"date"%' ORDER BY id`;

/*
 * #1004 follow-up: "On this day" under approval.
 *
 * A date playlist changes by itself every midnight. In a workspace that requires approval the
 * ordinary smart refresh only ever REMOVES items, so such a playlist sat waiting for a review every
 * day. What a reviewer approves for it is its rules AND its POOL: every library item those rules can
 * pick on any day (datePool), recorded in the submission's deps (lib/release-policy.js depsOf). Which
 * pool items play today is live data from that, like a data source's managed images (#1000/#1028).
 * So a refresh of a date playlist goes live unreviewed when nothing unreviewed can ride along:
 *
 *   - the playlist is published with no draft of its own (status 'published', and the rules being
 *     run are the released ones). A person's pending edit keeps it a draft: the refresh never
 *     touches it, and the edit waits for its own review;
 *   - it adds only items of the pool its last approved release reviewed (gatedDateLimit). A file
 *     uploaded, synced, imported, tagged, renamed or moved into reach later waits for the next
 *     approved release, so an editor cannot steer content onto screens through the rules. The same
 *     limit applies wherever it is flattened into another playlist, whoever publishes that one;
 *   - every published playlist the publish re-flattens (a parent, a campaign) holds no other
 *     playlist with unreleased state: no draft, and no smart child (other than a released daily
 *     one, limited the same way) whose current matches add to what it has live. Otherwise the
 *     republished parent would carry that state onto screens.
 */
let refreshGate = null;   // during refreshNow: { gated: Map(workspace -> bool), limits: Map(playlist -> limit|null) }

function workspaceGated(db, ws) {
  if (!ws) return false;
  if (!refreshGate) return !!require('./release-policy').approvalRequired(db, ws);
  if (!refreshGate.gated.has(ws)) refreshGate.gated.set(ws, !!require('./release-policy').approvalRequired(db, ws));
  return refreshGate.gated.get(ws);
}

// Published with no draft of its own: the rules a refresh would run are the ones a person released.
function releasedRules(row) {
  return !!(row && row.status === 'published' && row.smart_rules && row.smart_rules === row.published_smart_rules);
}

/*
 * The library a DATE rule set chooses from: playable rows minus a data source's managed images
 * (lib/data-sources/images.js). Those bytes are replaced live, without review, from a feed URL, and
 * the replacement's EXIF capture date is read (content-replace.js): whoever controls the feed could
 * serve any picture with today's date and have it play as a memory every day. They are feed
 * pictures, not memories, so no date playlist picks them, with or without approval.
 */
function dateRows(db, playlist) {
  const rows = playableRows(db, playlist);
  if (!playlist || !playlist.workspace_id) return rows;
  const key = `m:${playlist.workspace_id}`;
  let managed = contentCache && contentCache.get(key);
  if (!managed) {
    try {
      managed = new Set(db.prepare('SELECT content_id FROM data_source_images WHERE workspace_id = ? AND content_id IS NOT NULL')
        .all(playlist.workspace_id).map((r) => r.content_id));
    } catch (_) { managed = new Set(); }   // no data sources table (embedded schema, tests)
    if (contentCache) contentCache.set(key, managed);
  }
  return managed.size ? rows.filter((c) => !managed.has(c.id)) : rows;
}

/**
 * Every item a date playlist's rules can pick on SOME day: the date rule taken as "any photo or
 * video", plus what its fallback can play (the other rules, or the folder). Uncapped (the cap is per
 * day). This is what a review of such a playlist covers (release-policy depsOf).
 */
function datePool(db, playlist) {
  const rules = parseRules(playlist && playlist.smart_rules);
  if (!rules || !hasDateRule(rules)) return [];
  const rows = dateRows(db, playlist);
  const ctx = { folderSets: folderSetsFor(db, playlist, rules), onThisDay: () => true };
  const rest = rules.fallback === 'others' ? { ...rules, rules: rules.rules.filter((r) => r.field !== 'date') } : null;
  const folder = rules.fallback === 'folder' ? (ctx.folderSets.get(rules.fallback_folder) || new Set([rules.fallback_folder])) : null;
  return rows.filter((c) => contentMatches(rules, c, ctx)
    || (rest && rest.rules.length && contentMatches(rest, c, ctx))
    || (folder && c.folder_id && folder.has(c.folder_id)));
}

/**
 * In an approval-gated workspace, { allow } for a released daily playlist: the content it may play,
 * what is live now plus the pool its last approved release reviewed (the published submission's
 * deps.pool). No reviewed pool (released before this review model, or before approval was on): null,
 * the ordinary add-only gate.
 *
 * Applied during a refresh, and whenever the playlist is flattened into ANOTHER one (`nested`): a
 * parent's or campaign's release, or an ancestor republish, would otherwise carry the unlimited
 * matches onto screens (the parent's review stamps a daily child by its rules only). Not applied to
 * the playlist's own release, which the gate checked against the pool its approval covered.
 * null outside those, outside a gated workspace, or for a playlist with a draft of its own.
 */
function gatedDateLimit(db, playlist, nested = false) {
  if ((!refreshGate && !nested) || !playlist || !playlist.id || !workspaceGated(db, playlist.workspace_id)) return null;
  if (refreshGate && refreshGate.limits.has(playlist.id)) return refreshGate.limits.get(playlist.id);
  let limit = null;
  try {
    const row = db.prepare('SELECT status, smart_rules, published_smart_rules, published_snapshot FROM playlists WHERE id = ?').get(playlist.id);
    const pool = releasedRules(row) ? reviewedPool(db, playlist.id) : null;
    // No reviewed pool (released before this review model, or before approval was on): no limit,
    // and dateRefreshSkipsApproval says no, so the ordinary add-only gate applies as it always did.
    // Limiting to what is live would publish an empty day and keep it empty until a review.
    if (pool) {
      const allow = new Set(contentIdsOf(row.published_snapshot) || []);
      for (const cid of pool) allow.add(cid);
      limit = { allow };
    }
  } catch (_) { limit = { allow: new Set() }; }
  if (refreshGate) refreshGate.limits.set(playlist.id, limit);
  return limit;
}

/*
 * The pool the playlist's last released review covered (deps.pool of its latest published
 * submission), or null when it has none. A published submission never changes, so the parsed set is
 * cached by submission id: the five-minute sweep does not re-parse a large library's pool each time.
 */
const poolCache = new Map();
const POOL_CACHE_MAX = 64;
function reviewedPool(db, playlistId) {
  let sub;
  try {
    sub = require('./release-policy').latestPublishedSubmission(db, playlistId);
  } catch (_) { return null; }
  if (!sub) return null;
  if (poolCache.has(sub.id)) return poolCache.get(sub.id);
  let pool = null;
  try {
    const r = db.prepare("SELECT json_extract(deps, '$.pool') AS pool FROM submissions WHERE id = ?").get(sub.id);
    const arr = r && r.pool ? JSON.parse(r.pool) : null;
    pool = Array.isArray(arr) ? new Set(arr) : null;
  } catch (_) { pool = null; }
  if (poolCache.size >= POOL_CACHE_MAX) poolCache.delete(poolCache.keys().next().value);
  poolCache.set(sub.id, pool);
  return pool;
}

/*
 * Is this (hand-built) playlist's authored state what a person last released? Compared with its last
 * published revision, leaving out what ordinary operations change WITHOUT a revision, so a parent
 * does not stall its daily child for good:
 *   - the name and description (they apply live);
 *   - items whose content, widget, nested playlist or layout no longer exists, or whose content is
 *     inactive (a delete removes the row and scrubs the snapshot, an expiry switches it off);
 *   - the sort_order numbers themselves: only the items' relative order counts (a folder sync
 *     renumbers 0..n on every pass);
 *   - a zone or layout that no longer exists (a layout delete);
 *   - a corporate slot's name (renamed in place).
 * What remains is what a person would have to review: an item added, removed, reordered or changed.
 * No published revision: not known to be released.
 */
function releasedAsIs(db, pid) {
  const rv = require('./revisions');
  try {
    const rel = rv.lastPublished(db, 'playlist', pid);
    const cap = rel && rv.captureState(db, 'playlist', pid);
    if (!cap) return false;
    const exists = new Map();
    const tryPrep = (f) => { try { return f(); } catch (_) { return null; } };   // a table missing from a hand-built schema
    const Q = {
      content: tryPrep(() => db.prepare('SELECT 1 FROM content WHERE id = ? AND COALESCE(is_active, 1) = 1')),
      widget: tryPrep(() => db.prepare('SELECT 1 FROM widgets WHERE id = ?')),
      playlist: tryPrep(() => db.prepare('SELECT 1 FROM playlists WHERE id = ?')),
      layout: tryPrep(() => db.prepare('SELECT 1 FROM layouts WHERE id = ?')),
      zone: tryPrep(() => db.prepare('SELECT 1 FROM layout_zones WHERE id = ?')),
    };
    const has = (kind, id) => {
      if (!id || !Q[kind]) return false;
      const k = kind + '|' + id;
      if (!exists.has(k)) exists.set(k, !!Q[kind].get(id));
      return exists.get(k);
    };
    const CONTENT = 'content', WIDGET = 'widget', PLAYLIST = 'playlist', LAYOUT = 'layout', ZONE = 'zone';
    const live = (it) => (it.content_id ? has(CONTENT, it.content_id) : true)
      && (it.widget_id ? has(WIDGET, it.widget_id) : true)
      && (it.child_playlist_id ? has(PLAYLIST, it.child_playlist_id) : true)
      && (it.layout_ref_id ? has(LAYOUT, it.layout_ref_id) : true);
    const authored = (st) => {
      const { name, description, items, layout_id, ...rest } = st || {};   // eslint-disable-line no-unused-vars
      const out = { ...rest };
      if (layout_id && has(LAYOUT, layout_id)) out.layout_id = layout_id;
      out.items = (Array.isArray(items) ? items : []).filter((it) => it && live(it)).map((it) => {
        const { sort_order, slot_name, zone_id, ...keep } = it;   // eslint-disable-line no-unused-vars
        if (zone_id && has(ZONE, zone_id)) keep.zone_id = zone_id;
        return keep;
      });
      return rv.hashState(out);
    };
    return authored(rv.parseJson(rel.state, null)) === authored(cap.state);
  } catch (_) { return false; }
}

/*
 * Every published playlist that publishPlaylist(id) would republish after it, transitively: the
 * published parents that nest it and the published campaigns that play it in a zone, and theirs.
 */
function republishedAncestors(db, id) {
  const parentsOf = db.prepare(`SELECT DISTINCT p.id FROM playlists p JOIN playlist_items pi ON pi.playlist_id = p.id
                                 WHERE pi.child_playlist_id = ? AND p.status = 'published'`);
  const statusOf = db.prepare('SELECT status FROM playlists WHERE id = ?');
  const camp = require('./campaign');
  const seen = new Set([id]);
  const out = [];
  const queue = [id];
  while (queue.length) {
    const cur = queue.shift();
    const ups = parentsOf.all(cur).map((r) => r.id)
      .concat(camp.campaignsUsing(db, cur).filter((a) => (statusOf.get(a) || {}).status === 'published'));
    for (const anc of ups) {
      if (seen.has(anc)) continue;
      seen.add(anc);
      out.push(anc);
      queue.push(anc);
    }
  }
  return out;
}

// The playlists a playlist holds: nested children and campaign zone sources.
function childrenOf(db, pid) {
  const out = new Set(db.prepare('SELECT child_playlist_id AS id FROM playlist_items WHERE playlist_id = ? AND child_playlist_id IS NOT NULL').all(pid).map((r) => r.id));
  try {
    for (const r of db.prepare(`SELECT s.playlist_id AS id FROM playlist_item_zone_sources s JOIN playlist_items pi ON pi.id = s.item_id
                                 WHERE pi.playlist_id = ?`).all(pid)) out.add(r.id);
  } catch (_) { /* no campaign tables */ }
  return out;
}

/*
 * May this date playlist's refresh go live in an approval-gated workspace? See the block above.
 * `build` resolves a playlist's items as publish would (refreshNow's).
 */
function dateRefreshSkipsApproval(db, id, build) {
  const own = db.prepare('SELECT status, smart_rules, published_smart_rules FROM playlists WHERE id = ?').get(id);
  if (!releasedRules(own) || !changesDaily(own.smart_rules)) return false;
  // Never reviewed under this model: the ordinary gate (see gatedDateLimit).
  if (!reviewedPool(db, id)) return false;
  const st = db.prepare('SELECT status, smart_rules, published_smart_rules, published_snapshot FROM playlists WHERE id = ?');
  for (const anc of republishedAncestors(db, id)) {
    // ⚠️ Not status alone: a cloud-folder sync adds items to a published playlist and leaves it
    // 'published' while the change waits for review (lib/cloud-folders.js publishIfAllowed).
    if (!releasedAsIs(db, anc)) return false;
    for (const kid of childrenOf(db, anc)) {
      if (kid === id) continue;
      const k = st.get(kid);
      if (!k) continue;
      if (k.status !== 'published') return false;
      if (k.smart_rules) {
        if (k.smart_rules !== k.published_smart_rules) return false;
        // A released daily sibling with a reviewed pool is built within it (gatedDateLimit): its
        // day's change is as clean as this one's. Without one it is judged like any smart child.
        if (changesDaily(k.smart_rules) && reviewedPool(db, kid)) continue;
        const live = contentIdsOf(k.published_snapshot);
        if (!live || build(kid).some((i) => i && i.content_id && !live.has(i.content_id))) return false;
      } else if (!releasedAsIs(db, kid)) {
        return false;
      }
    }
  }
  return true;
}

/**
 * What a rule set selects right now, with the "On this day" context when it has a date rule:
 *   { rows, onThisDay: null | { date: 'YYYY-MM-DD', zone, zone_source, zones, fallback_used },
 *     memories: Map(content id -> { year, source: 'taken'|'uploaded' }) }
 * `opts.now` (ms) fixes the clock, for tests and the editor.
 */
function resolveMatches(db, playlist, rulesOverride, opts = {}) {
  const rules = rulesOverride || parseRules(playlist && playlist.smart_rules);
  if (!rules) return { rows: [], onThisDay: null, memories: new Map() };
  let rows = hasDateRule(rules) ? dateRows(db, playlist) : playableRows(db, playlist);
  // An approval-gated refresh of a daily playlist adds only from the pool its last approved release
  // reviewed (gatedDateLimit). A filtered copy: the cached rows are shared by the whole refresh.
  const limit = hasDateRule(rules) && changesDaily(playlist && playlist.smart_rules) ? gatedDateLimit(db, playlist, !!opts.nested) : null;
  if (limit) rows = rows.filter((c) => limit.allow.has(c.id));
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
function snapshotItems(db, playlist, opts = {}) {
  const rules = parseRules(playlist && playlist.smart_rules);
  if (!rules) return [];
  // opts.nested: flattened into another playlist (buildSnapshotItems depth > 0), see gatedDateLimit.
  return matchContent(db, playlist, rules, { nested: !!opts.nested }).map((c, i) => {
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
 * normal approved release. Except a released "On this day" playlist, whose daily change is the
 * point of its approved rules (dateRefreshSkipsApproval above).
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
  refreshGate = { gated, limits: new Map() };
  // Only a full sweep sees every date playlist, so only it may replace the remembered zones; any
  // narrower refresh adds to them. A zone left over from a deleted playlist costs at most one
  // early midnight run that publishes nothing (publishPlaylist is change-triggered).
  const fullSweep = !workspaceId && !only && !skipDate;
  let completed = false;
  try {
    for (const [id, ws] of targets) {
      if (seen.has(id)) continue;
      if (!gated.has(ws)) gated.set(ws, !!(ws && policy.approvalRequired(db, ws)));
      // A released "On this day" playlist goes live unreviewed (see dateRefreshSkipsApproval).
      if (gated.get(ws) && !dateRefreshSkipsApproval(db, id, build)) {
        // The ordinary gate. A daily playlist whose skip was refused is judged on its FULL matches:
        // with the pool limit a new unreviewed match would be filtered out rather than count as an
        // addition, and the change would pass as removal-only.
        // Only for this check: anything that flattens it later in the refresh (a parent's
        // republish) still builds it within its reviewed pool.
        const had = refreshGate.limits.has(id), kept = refreshGate.limits.get(id);
        refreshGate.limits.set(id, null);
        let after;
        try { after = new Set(build(id).map((i) => i && i.content_id).filter(Boolean)); }
        finally { if (had) refreshGate.limits.set(id, kept); else refreshGate.limits.delete(id); }
        const row = db.prepare('SELECT published_snapshot FROM playlists WHERE id = ?').get(id);
        const before = contentIdsOf(row && row.published_snapshot);
        const addsSomething = !before || [...after].some((cid) => !before.has(cid));
        if (addsSomething) continue;
        // Removal-only goes live as it always has: expired, deleted, untagged content must come off
        // screens. (A parent republished here flattens its current items; making every parent
        // rebuild in a gated workspace use its last RELEASED state is a separate change.)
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
    refreshGate = null;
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
  normalizeRules, parseRules, contentMatches, contentType, matchContent, resolveMatches, snapshotItems, folderSetsFor, ungrantedContentChange, SORT_COLUMNS,
  refreshNow, scheduleRefresh, notifyContentChanged, start, FIELDS, TYPES, OPS, MAX_LIMIT, FALLBACKS, isDateRules, changesDaily, datePool,
  nextMidnightDelay, midnightRun, sweep,
};
