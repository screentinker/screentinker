'use strict';

/*
 * Version history: one revision model for every authored resource.
 *
 * A revision is an immutable JSON snapshot of a resource's authored state at a meaningful save
 * (a Save button, a publish, a replacement upload, an import, a restore), with who did it and
 * how. Five resource types share the table and the API; what differs per type is only how its
 * state is captured, how two states are compared, and how a state is written back into the
 * resource's DRAFT.
 *
 * ⚠️ RESTORE NEVER TOUCHES THE LIVE VERSION. Restoring writes the old state into the draft
 * working copy (playlist_items, a deck's doc, or the draft_* column on widgets, layouts and
 * content) and records a NEW revision attributed to the restoring user. Publishing that draft
 * follows whatever the workspace's release policy is (lib/release-policy.js). History is
 * append-only: nothing here updates or deletes a revision's state.
 *
 * ⚠️ MEDIA BYTES ARE RETAINED, NOT REFERENCED. A content revision's file_ref points at a copy of
 * the bytes as they were, under <contentDir>/.history/. Restoring the metadata of a file whose
 * bytes were overwritten would not be a restore, so the replace path moves the old file there
 * before the new one takes its place, and lib/revision-retention.js prunes only what no
 * retained revision, live row, or pending submission still names.
 *
 * ⚠️ SECRETS. Widget configs can carry keys and tokens. redactState() masks any field whose
 * name looks like one before a state leaves the server, in listings, diffs and previews alike;
 * the stored state is complete so a restore is exact.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { resolveWithin } = require('./safe-path');

const RESOURCE_TYPES = ['content', 'playlist', 'layout', 'slide_deck', 'widget'];
const TABLE = { content: 'content', playlist: 'playlists', layout: 'layouts', slide_deck: 'slide_decks', widget: 'widgets' };
const HISTORY_DIR = '.history';
// Content ids are uuids; the check keeps a malformed one from ever naming .history itself or
// anything outside it.
const RETAINED_DIR_ID_RE = /^[A-Za-z0-9_-]+$/;
const SECRET_KEY_RE = /(api[_-]?key|secret|token|password|passwd|credential|auth)/i;

function nowSec() { return Math.floor(Date.now() / 1000); }
function uuid() { return crypto.randomUUID(); }

// Deterministic serialisation so identical states hash identically regardless of key order.
function stable(value) {
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map((k) => JSON.stringify(k) + ':' + stable(value[k])).join(',') + '}';
  }
  return JSON.stringify(value === undefined ? null : value);
}
/*
 * #1004 follow-up: an "On this day" playlist's items are the day's matches of its rules, which change
 * at every midnight by themselves and go live without a review (lib/smart-playlist.js
 * dateRefreshSkipsApproval). They are live data, like a data source's feed, so they stay in the
 * state (the reviewer still sees them) but out of its hash. Otherwise a person's pending submission
 * of such a playlist would go stale overnight and could never be approved and released.
 */
function hashState(state) {
  if (state && typeof state === 'object' && !Array.isArray(state) && typeof state.smart_rules === 'string'
      && require('./smart-playlist').changesDaily(state.smart_rules)) {
    const { items, ...authored } = state;   // eslint-disable-line no-unused-vars
    return crypto.createHash('sha256').update(stable(authored)).digest('hex');
  }
  return crypto.createHash('sha256').update(stable(state)).digest('hex');
}

// Does a stored revision hold exactly this state (items included, whatever the hash leaves out)?
function sameState(rev, state) {
  try { return stable(JSON.parse(rev.state)) === stable(JSON.parse(JSON.stringify(state))); } catch (_) { return false; }
}

function parseJson(text, fallback) {
  if (text == null) return fallback;
  if (typeof text !== 'string') return text;
  try { return JSON.parse(text); } catch (_) { return fallback; }
}

// ─── capture: the authored state of a resource as it is right now ────────────────────────────
// Only authored fields: never timestamps, never live external data (a weather widget's config,
// not its forecast), never player-facing derived rows like published_snapshot.

function scheduleBlocksFor(db, itemId) {
  try {
    return db.prepare('SELECT * FROM playlist_item_schedules WHERE playlist_item_id = ? ORDER BY id').all(itemId)
      .map((r) => { const o = { ...r }; delete o.id; delete o.playlist_item_id; return o; });
  } catch (_) { return []; }
}

// Smart snapshot items in the same shape capturePlaylist gives hand-built items, so the existing
// item diff (added / removed / reordered) reads them unchanged.
function smartItemsState(db, row) {
  try {
    return require('./smart-playlist').snapshotItems(db, row).map((it, i) => ({
      content_id: it.content_id || null, widget_id: null, child_playlist_id: null,
      zone_id: null, sort_order: i, duration_sec: it.duration_sec, muted: 0,
      play_from: null, play_until: null, enabled: 1, log_play: 1, fit_mode: null, play_when: null, weight: 1,
      schedules: [],
    }));
  } catch (_) { return []; }
}

function zoneSourcesOf(db, itemId) {
  const out = {};
  try { for (const r of db.prepare('SELECT zone_id, playlist_id FROM playlist_item_zone_sources WHERE item_id = ? ORDER BY zone_id').all(itemId)) out[r.zone_id] = r.playlist_id; } catch (_) { /* pre-migration */ }
  return out;
}

function capturePlaylist(db, row) {
  // slot_id (a corporate local slot placement) only when set — with its name, so a restore can say
  // which slot it could not bring back — and only where the column exists (hand-built fixtures).
  const hasSlots = require('./corporate/schema-probe').hasColumn(db, 'playlist_items', 'slot_id');
  const hasLayoutRef = require('./corporate/schema-probe').hasColumn(db, 'playlist_items', 'layout_ref_id');
  const hasTransparentBg = require('./corporate/schema-probe').hasColumn(db, 'playlist_items', 'transparent_bg');
  const items = db.prepare(`SELECT pi.id, pi.content_id, pi.widget_id, pi.child_playlist_id, pi.zone_id, pi.sort_order, pi.duration_sec, pi.muted, pi.play_from, pi.play_until, pi.enabled, pi.log_play, pi.fit_mode, pi.play_when, pi.weight, pi.repeat_every_sec, pi.play_to_end
                                   ${hasSlots ? ', pi.slot_id, (SELECT s.name FROM corporate_slots s WHERE s.id = pi.slot_id) AS slot_name' : ''}${hasLayoutRef ? ', pi.layout_ref_id' : ''}${hasTransparentBg ? ', pi.transparent_bg' : ''}
                              FROM playlist_items pi WHERE pi.playlist_id = ? ORDER BY pi.sort_order ASC, pi.id ASC`).all(row.id)
    .map((it) => ({
      content_id: it.content_id || null, widget_id: it.widget_id || null, child_playlist_id: it.child_playlist_id || null,
      zone_id: it.zone_id || null, sort_order: it.sort_order, duration_sec: it.duration_sec, muted: it.muted ? 1 : 0,
      play_from: it.play_from || null, play_until: it.play_until || null,
      enabled: it.enabled === 0 ? 0 : 1, log_play: it.log_play === 0 ? 0 : 1,
      fit_mode: it.fit_mode || null, play_when: it.play_when || null, weight: it.weight || 1,
      // Only when set, so capturing an unchanged pre-feature playlist yields the same state as before.
      ...(it.repeat_every_sec ? { repeat_every_sec: it.repeat_every_sec } : {}),
      ...(it.play_to_end ? { play_to_end: 1 } : {}),
      ...(it.transparent_bg ? { transparent_bg: 1 } : {}),   // #660, same rule
      ...(it.slot_id ? { slot_id: it.slot_id, slot_name: it.slot_name || null } : {}),
      // 3.0 campaigns: a layout item and its zones' playlists, only when set (same reason).
      ...(it.layout_ref_id ? { layout_ref_id: it.layout_ref_id, zone_sources: zoneSourcesOf(db, it.id) } : {}),
      schedules: scheduleBlocksFor(db, it.id),
    }));
  const state = { name: row.name, description: row.description || '', playback_order: row.playback_order || 'sequential', items };
  // 3.0 playlist layout: part of what a reviewer approves. Only when set, so an unchanged
  // pre-feature playlist captures the same state (and the same approval hash) as before.
  if (row.layout_id) state.layout_id = row.layout_id;
  if (row.background_color) state.background_color = row.background_color;   // #660, same rule
  if (row.smart_rules) {
    state.smart_rules = row.smart_rules;
    // ⚠️ A smart playlist's items are what its rules match NOW, not playlist_items (it has none).
    // Capturing them is what lets a reviewer see, and approve, the actual content going on screens;
    // capturing only the rules would approve "whatever happens to match at release time".
    state.items = smartItemsState(db, row);
  }
  return state;
}

function captureLayout(db, row) {
  const draft = parseJson(row.draft_zones, null);
  if (draft && Array.isArray(draft.zones)) {
    return { name: draft.name ?? row.name, width: draft.width ?? row.width, height: draft.height ?? row.height, zones: draft.zones.map(zoneState) };
  }
  const zones = db.prepare('SELECT * FROM layout_zones WHERE layout_id = ? ORDER BY sort_order, id').all(row.id).map(zoneState);
  return { name: row.name, width: row.width, height: row.height, zones };
}
function zoneState(z) {
  return {
    id: z.id, name: z.name, x_percent: z.x_percent, y_percent: z.y_percent, width_percent: z.width_percent,
    height_percent: z.height_percent, z_index: z.z_index || 0, zone_type: z.zone_type || 'content',
    fit_mode: z.fit_mode || 'contain', background_color: z.background_color || '#000000', sort_order: z.sort_order || 0,
  };
}

function captureWidget(db, row) {
  const draft = parseJson(row.draft_config, null);
  if (draft && typeof draft === 'object' && draft.config) return { name: draft.name ?? row.name, widget_type: row.widget_type, config: draft.config };
  return { name: row.name, widget_type: row.widget_type, config: parseJson(row.config, {}) };
}

function captureDeck(db, row) {
  return { name: row.name, doc: parseJson(row.doc, { slides: [] }) };
}

const CONTENT_FIELDS = ['filename', 'mime_type', 'file_size', 'duration_sec', 'width', 'height', 'remote_url', 'subtitle_url',
  'subtitle_lang', 'expires_at', 'folder_id', 'bundle_entry', 'byte_digest', 'captions_enabled', 'captions_lang', 'unstable_connection', 'tls_self_signed', 'fisheye', 'tags', 'meta'];
/*
 * The fields a content DRAFT can carry and a release applies, in one place so that what a restore
 * writes into the draft and what publishing the draft copies to the live row cannot drift apart
 * (they did: remote_url was captured, restored into the draft, and then ignored on release, so a
 * "successful" restore left the new URL playing). Everything captured except folder_id, which
 * organises the library rather than describing the item.
 */
const CONTENT_DRAFT_FIELDS = CONTENT_FIELDS.filter((k) => k !== 'folder_id');
/* Of those, the ones that change what a screen shows. Under approval, edits to these are drafts. */
const CONTENT_PLAYBACK_FIELDS = ['remote_url', 'mime_type', 'subtitle_url', 'subtitle_lang', 'captions_enabled', 'captions_lang', 'unstable_connection', 'tls_self_signed', 'fisheye', 'audio_guide_enabled'];
function captureContent(db, row) {
  const draft = parseJson(row.draft_json, null);
  const src = draft ? { ...row, ...draft } : row;
  const state = {};
  for (const k of CONTENT_FIELDS) if (k in src) state[k] = src[k] === undefined ? null : src[k];
  // The bytes are identified by filepath (for the retention copy) and digest (for "did they change").
  state.filepath = src.filepath || null;
  state.thumbnail_path = src.thumbnail_path || null;
  return state;
}

/*
 * A switch over the five names, never `obj[type]()`: `type` reaches here from route params, and on
 * an object literal 'constructor' / '__proto__' / 'toString' are truthy inherited members — the old
 * `if (!TABLE[type])` guard let them through to a SELECT FROM "function Object()...".
 */
function captureState(db, type, id) {
  if (!Object.prototype.hasOwnProperty.call(TABLE, type)) throw new Error(`unknown resource type: ${type}`);
  const row = db.prepare(`SELECT * FROM ${TABLE[type]} WHERE id = ?`).get(id);
  if (!row) return null;
  let state;
  switch (type) {
    case 'content': state = captureContent(db, row); break;
    case 'playlist': state = capturePlaylist(db, row); break;
    case 'layout': state = captureLayout(db, row); break;
    case 'slide_deck': state = captureDeck(db, row); break;
    case 'widget': state = captureWidget(db, row); break;
    default: throw new Error(`unknown resource type: ${type}`);
  }
  return { row, state };
}

/** Live (released) state, ignoring any draft. What players are showing. */
function captureLiveState(db, type, id) {
  const table = TABLE[type];
  const row = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
  if (!row) return null;
  const live = { ...row, draft_zones: null, draft_config: null, draft_json: null };
  if (type === 'playlist') {
    const snap = row.smart_rules
      ? parseJson(row.published_snapshot, null)
      : (parseJson(row.published_structure, null) || parseJson(row.published_snapshot, null));
    if (!snap) return null;
    return { name: row.name, description: row.description || '', items: snap.map((it, i) => ({
      content_id: it.content_id || null, widget_id: it.widget_id || null, child_playlist_id: it.child_playlist_id || null,
      zone_id: it.zone_id || null, sort_order: it.sort_order ?? i, duration_sec: it.duration_sec, muted: it.muted ? 1 : 0, schedules: it.schedules || [],
    })) };
  }
  if (type === 'slide_deck') return null;   // a deck's release is its playlist's snapshot
  return { content: captureContent, layout: captureLayout, widget: captureWidget }[type](db, live);
}

// ─── record ──────────────────────────────────────────────────────────────────────────────────

function latest(db, type, id) {
  return db.prepare('SELECT * FROM revisions WHERE resource_type = ? AND resource_id = ? ORDER BY rev_no DESC LIMIT 1').get(type, id) || null;
}

/*
 * A burst of the same edit by the same person folds into one revision. Clicking a duration
 * spinner from 10 to 20 used to write ten revisions, and with retention keeping the newest
 * REVISION_KEEP per resource that pushed the meaningful history out. The folded revision still
 * names who did it and holds the final state; the window is fixed from the revision's
 * created_at, so a long session still lands as several versions you can roll back to.
 *
 * Only an unpublished, non-baseline revision with no file change and no submission pointing at
 * it is folded into: anything a release or a review refers to stays exactly as it was.
 */
const COALESCE_SEC = Math.max(0, parseInt(process.env.REVISION_COALESCE_SEC || '120', 10) || 0);

function canCoalesce(db, prev, { actor, summary, fileRef, submissionId }) {
  if (!COALESCE_SEC || !prev || !actor || !actor.userId) return false;
  if (prev.published_at || prev.is_baseline || prev.submission_id || submissionId) return false;
  if (prev.actor_user_id !== actor.userId || (prev.actor_kind || 'user') !== (actor.kind || 'user')) return false;
  if (prev.summary !== String(summary || '').slice(0, 300)) return false;
  if ((prev.file_ref || null) !== (fileRef || null)) return false;
  if (nowSec() - prev.created_at > COALESCE_SEC) return false;
  try {
    if (db.prepare('SELECT 1 FROM submissions WHERE revision_id = ? LIMIT 1').get(prev.id)) return false;
  } catch (e) {
    if (!/no such table: submissions/.test(String(e && e.message))) throw e;
  }
  return true;
}

/**
 * Append a revision. Identical state to the latest revision (same hash, same file) records
 * nothing and returns the existing row: a Save that changed nothing is not a version.
 */
function record(db, { type, id, workspaceId, actor = {}, summary = '', state, fileRef = null, thumbRef = null, submissionId = null, publishedAt = null, publishedBy = null, isBaseline = 0, createdAt = null, force = false }) {
  if (!RESOURCE_TYPES.includes(type)) throw new Error(`unknown resource type: ${type}`);
  if (!state) throw new Error('state required');
  const hash = hashState(state);
  const prev = latest(db, type, id);
  // sameState as well as the hash: a daily playlist's hash leaves its items out (hashState), and a
  // revision whose stored items are another day's would show a reviewer the wrong photos.
  if (!force && prev && prev.state_hash === hash && sameState(prev, state) && (prev.file_ref || null) === (fileRef || null) && !publishedAt) return prev;
  if (!force && !publishedAt && !isBaseline && canCoalesce(db, prev, { actor, summary, fileRef, submissionId })) {
    db.prepare('UPDATE revisions SET state = ?, state_hash = ?, thumb_ref = ? WHERE id = ?')
      .run(JSON.stringify(state), hash, thumbRef || null, prev.id);
    return { ...prev, state: JSON.stringify(state), state_hash: hash, thumb_ref: thumbRef || null };
  }
  const rev = {
    id: uuid(), workspace_id: workspaceId || null, resource_type: type, resource_id: id,
    rev_no: prev ? prev.rev_no + 1 : 1, created_at: createdAt || nowSec(),
    actor_user_id: actor.userId || null, actor_kind: actor.kind || 'user', actor_label: actor.label || null,
    summary: String(summary || '').slice(0, 300), state: JSON.stringify(state), state_hash: hash,
    file_ref: fileRef || null, thumb_ref: thumbRef || null, parent_id: prev ? prev.id : null,
    submission_id: submissionId || null, published_at: publishedAt || null, published_by: publishedBy || null, is_baseline: isBaseline ? 1 : 0,
  };
  db.prepare(`INSERT INTO revisions (id, workspace_id, resource_type, resource_id, rev_no, created_at, actor_user_id, actor_kind, actor_label,
                summary, state, state_hash, file_ref, thumb_ref, parent_id, submission_id, published_at, published_by, is_baseline)
              VALUES (@id, @workspace_id, @resource_type, @resource_id, @rev_no, @created_at, @actor_user_id, @actor_kind, @actor_label,
                @summary, @state, @state_hash, @file_ref, @thumb_ref, @parent_id, @submission_id, @published_at, @published_by, @is_baseline)`).run(rev);
  return rev;
}

/**
 * Capture the current state and record it. The common call from a route after a save.
 *
 * A database without the revisions table (a hand-built fixture, or a server whose migration has
 * not run) must not turn every save into a 500: history is bookkeeping beside the save, not a
 * precondition of it. That one error is warned once and skipped; anything else still throws.
 */
let warnedNoTable = false;
function recordCurrent(db, type, id, { actor, summary, submissionId, publishedAt, publishedBy, force } = {}) {
  const cap = captureState(db, type, id);
  if (!cap) return null;
  const fileRef = type === 'content' ? (cap.state.filepath || null) : null;
  const thumbRef = type === 'content' ? (cap.state.thumbnail_path || null) : null;
  try {
    return record(db, { type, id, workspaceId: cap.row.workspace_id || null, actor, summary, state: cap.state, fileRef, thumbRef, submissionId, publishedAt, publishedBy, force });
  } catch (e) {
    if (!/no such table: revisions/.test(String(e && e.message))) throw e;
    if (!warnedNoTable) { warnedNoTable = true; console.warn('[revisions] revisions table missing; history not recorded (migration pending?)'); }
    return null;
  }
}

/** Mark the revision that matches the live state as published (or record one if none does). */
function markPublished(db, type, id, { actor, summary = 'Published', submissionId = null } = {}) {
  const cap = captureState(db, type, id);
  if (!cap) return null;
  const hash = hashState(cap.state);
  const now = nowSec();
  const match = db.prepare('SELECT * FROM revisions WHERE resource_type = ? AND resource_id = ? AND state_hash = ? ORDER BY rev_no DESC LIMIT 5').all(type, id, hash)
    .find((r) => sameState(r, cap.state));
  if (match) {
    db.prepare('UPDATE revisions SET published_at = ?, published_by = ?, submission_id = COALESCE(submission_id, ?) WHERE id = ?')
      .run(now, actor && actor.userId || null, submissionId, match.id);
    return { ...match, published_at: now };
  }
  return recordCurrent(db, type, id, { actor, summary, submissionId, publishedAt: now, publishedBy: actor && actor.userId || null, force: true });
}

// ─── baseline ────────────────────────────────────────────────────────────────────────────────

function baselineAll(db) {
  let n = 0;
  for (const type of RESOURCE_TYPES) {
    const table = TABLE[type];
    let rows;
    try { rows = db.prepare(`SELECT * FROM ${table}`).all(); } catch (_) { continue; }
    for (const row of rows) {
      if (latest(db, type, row.id)) continue;
      let state;
      try { state = captureState(db, type, row.id).state; } catch (_) { continue; }
      const publishedAt = type === 'playlist' && row.status === 'published' && row.published_snapshot ? (row.updated_at || row.created_at || null) : null;
      record(db, {
        type, id: row.id, workspaceId: row.workspace_id || null,
        actor: { userId: null, kind: 'baseline', label: null },
        summary: 'Baseline: state at upgrade',
        state, fileRef: type === 'content' ? (row.filepath || null) : null, thumbRef: type === 'content' ? (row.thumbnail_path || null) : null,
        publishedAt, isBaseline: 1, createdAt: row.updated_at || row.created_at || nowSec(),
      });
      n++;
    }
  }
  return n;
}

/** First revision for every resource in a workspace that has none yet (imports). */
function recordMissingIn(db, workspaceId, actor, summary) {
  let n = 0;
  for (const type of RESOURCE_TYPES) {
    const rows = db.prepare(`SELECT id FROM ${TABLE[type]} WHERE workspace_id = ? AND id NOT IN (SELECT resource_id FROM revisions WHERE resource_type = ?)`).all(workspaceId, type);
    for (const r of rows) { if (recordCurrent(db, type, r.id, { actor, summary })) n++; }
  }
  return n;
}

// ─── media retention ─────────────────────────────────────────────────────────────────────────

function historyDir() { return path.join(config.contentDir, HISTORY_DIR); }

/**
 * Keep the bytes a content row is about to stop pointing at. Returns the retained path
 * (relative to the content dir) or null when there was nothing to keep. Moves when this row
 * is the only reference; copies when another row still serves the same file.
 */
function retainContentFile(db, contentId, relPath, tag) {
  if (!relPath) return null;
  const src = path.join(config.contentDir, path.basename(String(relPath)));
  if (!fs.existsSync(src)) {
    /*
     * The live copy is in a storage backend (lib/storage), not on this disk. Retaining it is a
     * re-label, not a copy: its location rows become `history` under a ref this revision names, and
     * the object stays exactly where it is — referenced, so nothing deletes it until retention lets
     * the ref go. Returns null when there is no remote copy either, as before.
     */
    const row = db.prepare('SELECT filepath, thumbnail_path FROM content WHERE id = ?').get(contentId) || {};
    const kind = relPath === row.thumbnail_path && relPath !== row.filepath ? 'thumb' : 'asset';
    return require('./storage/locations').retainRemote(contentId, kind, tag, relPath);
  }
  // contentId names a directory under .history, so it gets the same shape check removeRetainedFiles
  // applies before it deletes one. Callers pass a row id that was just read, but this is the
  // function that creates the directory and moves bytes into it, so it does not take that on trust.
  const dir = RETAINED_DIR_ID_RE.test(String(contentId || '')) ? resolveWithin(historyDir(), String(contentId)) : null;
  if (!dir) throw new Error('retainContentFile: invalid content id');
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, `${tag}__${path.basename(src)}`);
  const rel = path.join(HISTORY_DIR, contentId, path.basename(dest));
  if (fs.existsSync(dest)) return rel;
  const others = db.prepare('SELECT COUNT(*) AS n FROM content WHERE (filepath = ? OR thumbnail_path = ?) AND id != ?').get(relPath, relPath, contentId).n;
  if (others > 0) fs.copyFileSync(src, dest); else fs.renameSync(src, dest);
  return rel;
}

/**
 * Drop a superseded content draft's files WITHOUT breaking history. A pending file that some
 * revision still points at (the "Restored from #n" revision of a restore, the "Replaced file
 * (draft)" revision of a replace) moves into .history and the revisions follow it; a file nothing
 * describes is deleted; the live row's own files are never touched. Discarding a draft used to
 * unlink blindly, and the next restore of that revision answered 409 "no longer retained".
 */
function disposeDraftFiles(db, contentId, draft, live) {
  if (!draft) return;
  for (const [key, refCol] of [['filepath', 'file_ref'], ['thumbnail_path', 'thumb_ref']]) {
    const p = draft[key];
    if (!p) continue;
    if (live && (p === live.filepath || p === live.thumbnail_path)) continue;
    if (String(p).replace(/\\/g, '/').startsWith(HISTORY_DIR + '/')) continue;
    const referenced = db.prepare(`SELECT COUNT(*) AS n FROM revisions WHERE ${refCol} = ?`).get(p).n
      + db.prepare('SELECT COUNT(*) AS n FROM content WHERE (filepath = ? OR thumbnail_path = ?) AND id != ?').get(p, p, contentId).n;
    if (referenced) {
      const rel = retainContentFile(db, contentId, p, 'draft');
      if (rel) db.prepare(`UPDATE revisions SET ${refCol} = ? WHERE ${refCol} = ?`).run(rel, p);
    } else {
      try { fs.unlinkSync(path.join(config.contentDir, path.basename(String(p)))); } catch (_) { /* already gone */ }
    }
  }
}

/*
 * ⚠️ DELETING A RESOURCE DELETES ITS HISTORY, SUBMISSIONS FIRST. submissions.revision_id is
 * `NOT NULL REFERENCES revisions(id)` with NO ACTION and foreign_keys is ON, so deleting the
 * revisions of anything that was ever submitted for approval throws "FOREIGN KEY constraint
 * failed". DELETE /api/content/:id did exactly that inside a try/catch(_){} that also held the
 * .history removal: the error was swallowed, the rows survived, revision-retention keeps any
 * revision a submission names (and every .history file such a revision names), and the "deleted"
 * media stayed on disk for good while the route answered success. Every deletion path goes
 * through these two helpers so the order is decided once.
 */
function deleteHistoryRows(db, resourceType, resourceId) {
  db.prepare('DELETE FROM submissions WHERE resource_type = ? AND resource_id = ?').run(resourceType, resourceId);
  db.prepare('DELETE FROM revisions WHERE resource_type = ? AND resource_id = ?').run(resourceType, resourceId);
}


/** Remove <contentDir>/.history/<contentId>/ (the retained copies of a DELETED content row). */
function removeRetainedFiles(contentId) {
  const id = String(contentId || '');
  if (!RETAINED_DIR_ID_RE.test(id)) return false;
  fs.rmSync(path.join(historyDir(), id), { recursive: true, force: true });
  return true;
}

/** Absolute path for a revision's retained file, or the live file when the ref IS the live one. */
function resolveFileRef(ref) {
  if (!ref) return null;
  // A copy retained in a storage backend has no local path; see refExists / storage/locations.
  if (require('./storage/locations').isStorageRef(ref)) return null;
  const clean = String(ref).replace(/\\/g, '/');
  const abs = clean.startsWith(HISTORY_DIR + '/')
    ? path.join(historyDir(), clean.slice(HISTORY_DIR.length + 1).split('/').map((s) => path.basename(s)).join(path.sep))
    : path.join(config.contentDir, path.basename(clean));
  const base = path.resolve(config.contentDir);
  if (!path.resolve(abs).startsWith(base + path.sep)) return null;
  return fs.existsSync(abs) ? abs : null;
}

/** Is this revision's retained file still available, wherever it is stored? */
function refExists(ref) {
  if (!ref) return false;
  const loc = require('./storage/locations');
  return loc.isStorageRef(ref) ? loc.refExists(ref) : !!resolveFileRef(ref);
}

/**
 * Fetch a revision's retained copies into contentDir when they live in a storage backend, so the
 * restore below (synchronous, local-file based) can use them. Returns { file, thumb } absolute
 * temp paths (null where the ref is local or absent); the restore copies and the caller deletes.
 */
async function materializeRefs(db, rev) {
  const loc = require('./storage/locations');
  const out = { file: null, thumb: null };
  for (const [ref, k] of [[rev.file_ref, 'file'], [rev.thumb_ref, 'thumb']]) {
    if (!ref || !loc.isStorageRef(ref)) continue;
    const locs = loc.orderForRead(loc.historyLocations(ref));
    if (!locs.length) continue;
    const dest = path.join(config.contentDir, `.restore-${crypto.randomBytes(6).toString('hex')}${path.extname(String(ref))}`);
    try { await loc.downloadTo({ id: rev.resource_id }, 'history', dest, { locations: locs }); out[k] = dest; }
    catch (e) { try { fs.unlinkSync(dest); } catch (_) {} }
  }
  return out;
}

// ─── redaction ───────────────────────────────────────────────────────────────────────────────

function redact(value, key) {
  if (key && SECRET_KEY_RE.test(key) && typeof value === 'string' && value) return '***';
  if (Array.isArray(value)) return value.map((v) => redact(v));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = redact(v, k);
    return out;
  }
  return value;
}
function redactState(state) { return redact(state); }

// ─── diff ────────────────────────────────────────────────────────────────────────────────────

function fieldDiff(a, b, skip = new Set()) {
  const changed = [];
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  for (const k of keys) {
    if (skip.has(k)) continue;
    if (stable(a ? a[k] : undefined) !== stable(b ? b[k] : undefined)) changed.push({ field: k, from: redact(a ? a[k] : null, k), to: redact(b ? b[k] : null, k) });
  }
  return changed;
}

function listDiff(as, bs, keyOf, label, skip = new Set()) {
  const ka = as.map(keyOf), kb = bs.map(keyOf);
  const setA = new Set(ka), setB = new Set(kb);
  const added = bs.filter((x, i) => !setA.has(kb[i])).map(label);
  const removed = as.filter((x, i) => !setB.has(ka[i])).map(label);
  const common = ka.filter((k) => setB.has(k));
  const orderA = common, orderB = kb.filter((k) => setA.has(k));
  const reordered = orderA.join('|') !== orderB.join('|');
  const changed = [];
  for (const k of common) {
    const x = as[ka.indexOf(k)], y = bs[kb.indexOf(k)];
    const d = fieldDiff(x, y, skip);
    if (d.length) changed.push({ item: label(y), changes: d });
  }
  return { added, removed, reordered, changed };
}

function diffStates(type, a, b) {
  a = a || {}; b = b || {};
  if (type === 'playlist') {
    const key = (it) => `${it.content_id || ''}|${it.widget_id || ''}|${it.child_playlist_id || ''}|${it.zone_id || ''}`;
    const label = (it) => ({ content_id: it.content_id, widget_id: it.widget_id, child_playlist_id: it.child_playlist_id, zone_id: it.zone_id, duration_sec: it.duration_sec });
    // sort_order is the item's position: an insertion moves every later item's, and position is
    // already reported as added / removed / reordered. Not a change to the item itself.
    return { fields: fieldDiff(a, b, new Set(['items'])), items: listDiff(a.items || [], b.items || [], key, label, new Set(['sort_order'])) };
  }
  if (type === 'layout') {
    return { fields: fieldDiff(a, b, new Set(['zones'])), zones: listDiff(a.zones || [], b.zones || [], (z) => z.id, (z) => ({ id: z.id, name: z.name })) };
  }
  if (type === 'slide_deck') {
    const sa = (a.doc && a.doc.slides) || [], sb = (b.doc && b.doc.slides) || [];
    const docA = { ...(a.doc || {}) }, docB = { ...(b.doc || {}) }; delete docA.slides; delete docB.slides;
    return { fields: [...fieldDiff({ name: a.name }, { name: b.name }), ...fieldDiff(docA, docB)], slides: listDiff(sa, sb, (s) => s.id, (s) => ({ id: s.id, name: s.name })) };
  }
  if (type === 'widget') return { fields: [...fieldDiff({ name: a.name }, { name: b.name }), ...fieldDiff(a.config || {}, b.config || {}).map((d) => ({ ...d, field: 'config.' + d.field }))] };
  return { fields: fieldDiff(a, b) };
}

/*
 * A submitted state against the LIVE one (the Reviews page). captureLiveState rebuilds a playlist
 * from its published snapshot, which records fewer fields than captureState (no enabled, weight,
 * playback_order ...), and its item schedules are in the snapshot's {days,start,end} shape. Diffing
 * the two raw marked every item "changed" whenever anything was added. Compare only what the live
 * side records, with the schedules in one shape. captureLiveState itself is left alone: submit()
 * hashes it.
 */
function scheduleShape(s) {
  if (!s || typeof s !== 'object') return s;
  const days = Array.isArray(s.days) ? s.days : String(s.active_days ?? '').split(',').filter((x) => x !== '').map(Number);
  return { days, start: s.start ?? s.start_time ?? null, end: s.end ?? s.end_time ?? null, start_date: s.start_date || null, end_date: s.end_date || null };
}
/** id -> name for what a playlist's states name (items and zones), in its own workspace only. For the version history. */
function namesIn(db, workspaceId, ...states) {
  const names = {};
  const get = { content_id: 'SELECT filename AS n FROM content WHERE id = ? AND workspace_id IS ?', widget_id: 'SELECT name AS n FROM widgets WHERE id = ? AND workspace_id IS ?', child_playlist_id: 'SELECT name AS n FROM playlists WHERE id = ? AND workspace_id IS ?', zone_id: 'SELECT z.name AS n FROM layout_zones z JOIN layouts l ON l.id = z.layout_id WHERE z.id = ? AND (l.workspace_id IS ? OR l.workspace_id IS NULL)' };
  for (const st of states) for (const it of (st && Array.isArray(st.items) ? st.items : [])) for (const k of Object.keys(get)) {
    const id = it && it[k];
    if (!id || names[id] !== undefined) continue;
    const row = db.prepare(get[k]).get(id, workspaceId);
    names[id] = row ? row.n : null;
  }
  return names;
}
function diffFromLive(type, live, state) {
  if (type !== 'playlist' || !live || !state) return diffStates(type, live, state);
  const pick = (o, keys) => { const out = {}; for (const k of keys) if (k in o) out[k] = o[k]; return out; };
  const top = Object.keys(live).filter((k) => k !== 'items');
  const itemKeys = new Set();
  for (const it of live.items || []) for (const k of Object.keys(it)) itemKeys.add(k);
  const shapeItem = (it) => {
    const o = pick(it, itemKeys);
    if (itemKeys.has('schedules')) o.schedules = (it.schedules || []).map(scheduleShape);
    return o;
  };
  return diffStates(type,
    { ...pick(live, top), items: (live.items || []).map(shapeItem) },
    { ...pick(state, top), items: (state.items || []).map(shapeItem) });
}

// ─── restore: write an old state into the DRAFT and record it ────────────────────────────────

function restoreToDraft(db, { type, id, revisionId, actor, materialized = null }) {
  const rev = db.prepare('SELECT * FROM revisions WHERE id = ? AND resource_type = ? AND resource_id = ?').get(revisionId, type, id);
  if (!rev) { const e = new Error('Revision not found'); e.status = 404; throw e; }
  const state = parseJson(rev.state, null);
  if (!state) { const e = new Error('Revision state is unreadable'); e.status = 500; throw e; }
  const table = TABLE[type];
  const row = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
  if (!row) { const e = new Error('Resource not found'); e.status = 404; throw e; }
  const now = nowSec();
  const dropped = [];   // local slots a playlist revision could not bring back

  if (type === 'content') {
    // The bytes must still exist, or this is a rename pretending to be a restore.
    const abs = rev.file_ref ? ((materialized && materialized.file) || resolveFileRef(rev.file_ref)) : null;
    // A revision whose file IS the live file (bytes unchanged since) needs no copy — and for an item
    // whose bytes are in a storage backend there is no local file to find (lib/storage).
    const isLiveFile = rev.file_ref && rev.file_ref === row.filepath && require('./storage/locations').hasExplicitLocations(id);
    if (rev.file_ref && !abs && !isLiveFile) { const e = new Error('The media for this revision is no longer retained, so it cannot be restored'); e.status = 409; throw e; }
    let pendingPath = null;
    if (abs) {
      const ext = path.extname(abs);
      pendingPath = `restore-${rev.rev_no}-${crypto.randomBytes(6).toString('hex')}${ext}`;
      fs.copyFileSync(abs, path.join(config.contentDir, pendingPath));
    }
    let thumbPath = null;
    const thumbAbs = rev.thumb_ref ? ((materialized && materialized.thumb) || resolveFileRef(rev.thumb_ref)) : null;
    if (thumbAbs) {
      thumbPath = `thumb_restore-${rev.rev_no}-${crypto.randomBytes(6).toString('hex')}${path.extname(thumbAbs)}`;
      fs.copyFileSync(thumbAbs, path.join(config.contentDir, thumbPath));
    }
    // A draft that was already pending (an earlier restore, a replaced file) is superseded: its
    // bytes are retained if any revision still describes them, otherwise removed.
    disposeDraftFiles(db, id, parseJson(row.draft_json, null), row);
    const { folder_id: _folder, ...fields } = state;
    const draft = {
      ...fields,
      filepath: pendingPath || state.filepath || row.filepath,
      // No retained thumbnail: keep the live one when the bytes are unchanged (a URL restore), drop it when they are not.
      thumbnail_path: thumbPath || (pendingPath ? null : row.thumbnail_path),
      restored_from: rev.id,
    };
    db.prepare('UPDATE content SET draft_json = ? WHERE id = ?').run(JSON.stringify(draft), id);
  } else if (type === 'playlist') {
    const hasSlots = require('./corporate/schema-probe').hasColumn(db, 'playlist_items', 'slot_id');
    const txn = db.transaction(() => {
      db.prepare('DELETE FROM playlist_items WHERE playlist_id = ?').run(id);
      // ⚠️ slot_id is restored too, or a corporate revision brings its local slots back as all-NULL
      // ghost items (spec §6.1-6).
      const ins = db.prepare(`INSERT INTO playlist_items (playlist_id, content_id, widget_id, child_playlist_id, zone_id, sort_order, duration_sec, muted, play_from, play_until, enabled, log_play, fit_mode, play_when, weight, repeat_every_sec, play_to_end${hasSlots ? ', slot_id' : ''}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${hasSlots ? ', ?' : ''})`);
      // A smart revision's items are its matches at the time, not rows to recreate.
      for (const it of (state.smart_rules ? [] : (state.items || []))) {
        /*
         * A slot placement comes back only while its slot still exists in THIS playlist: a slot that
         * was removed and then hard-deleted by the sweep (or one belonging elsewhere) is reported in
         * `dropped` instead of being silently skipped by the FK catch below. A retired one is
         * un-retired — with its stores' content still attached.
         */
        if (it.slot_id) {
          const slot = hasSlots ? db.prepare('SELECT id, playlist_id FROM corporate_slots WHERE id = ?').get(it.slot_id) : null;
          if (!slot || slot.playlist_id !== id) { dropped.push({ slot_id: it.slot_id, slot_name: it.slot_name || null }); continue; }
          db.prepare('UPDATE corporate_slots SET retired_at = NULL WHERE id = ?').run(it.slot_id);
        }
        try {
          // 3.0 campaigns: a layout item whose layout is gone is not restored (nothing to show).
          if (it.layout_ref_id && !db.prepare('SELECT 1 FROM layouts WHERE id = ?').get(it.layout_ref_id)) continue;
          const r = ins.run(id, it.content_id || null, it.widget_id || null, it.child_playlist_id || null, it.zone_id || null, it.sort_order, it.duration_sec, it.muted ? 1 : 0, it.play_from || null, it.play_until || null, it.enabled === 0 ? 0 : 1, it.log_play === 0 ? 0 : 1, it.fit_mode || null, it.play_when || null, it.weight || 1, it.repeat_every_sec || null, it.play_to_end ? 1 : null, ...(hasSlots ? [it.slot_id || null] : []));
          if (it.transparent_bg) db.prepare('UPDATE playlist_items SET transparent_bg = 1 WHERE id = ?').run(r.lastInsertRowid);   // #660
          if (it.layout_ref_id) {
            db.prepare('UPDATE playlist_items SET layout_ref_id = ? WHERE id = ?').run(it.layout_ref_id, r.lastInsertRowid);
            for (const [zid, pid] of Object.entries(it.zone_sources || {})) {
              try { db.prepare('INSERT INTO playlist_item_zone_sources (item_id, zone_id, playlist_id) VALUES (?, ?, ?)').run(r.lastInsertRowid, zid, pid); } catch (_) { /* zone or playlist gone */ }
            }
          }
          for (const b of it.schedules || []) {
            const cols = Object.keys(b);
            if (!cols.length) continue;
            try {
              db.prepare(`INSERT INTO playlist_item_schedules (playlist_item_id, ${cols.join(', ')}) VALUES (?, ${cols.map(() => '?').join(', ')})`)
                .run(r.lastInsertRowid, ...cols.map((c) => b[c]));
            } catch (_) { /* a block whose shape no longer matches is dropped, the item is kept */ }
          }
        } catch (e) {
          if (!/FOREIGN KEY/i.test(e.message)) throw e;   // a referenced asset was deleted: skip the item
        }
      }
      db.prepare("UPDATE playlists SET name = ?, description = ?, playback_order = ?, smart_rules = ?, status = 'draft', updated_at = ? WHERE id = ?")
        .run(state.name || row.name, state.description || '', state.playback_order || row.playback_order || 'sequential', state.smart_rules || null, now, id);
      if (require('./corporate/schema-probe').hasColumn(db, 'playlists', 'background_color')) {
        db.prepare('UPDATE playlists SET background_color = ? WHERE id = ?').run(require('./backgrounds').normalizePlaylistBg(state.background_color), id);   // #660
      }
      if (require('./corporate/schema-probe').hasColumn(db, 'playlists', 'layout_id')) {
        // A layout that has since been deleted (or now belongs elsewhere) is not restored.
        const l = state.layout_id ? db.prepare('SELECT is_template, workspace_id FROM layouts WHERE id = ?').get(state.layout_id) : null;
        const ok = l && (l.is_template || l.workspace_id === row.workspace_id);
        db.prepare('UPDATE playlists SET layout_id = ? WHERE id = ?').run(ok ? state.layout_id : null, id);
      }
    });
    txn();
  } else if (type === 'layout') {
    db.prepare('UPDATE layouts SET draft_zones = ? WHERE id = ?').run(JSON.stringify({ name: state.name, width: state.width, height: state.height, zones: state.zones || [] }), id);
  } else if (type === 'slide_deck') {
    // A restore is a write like a save: it moves the deck's revision on, so an editor still open on
    // the version before it gets a 409 DECK_CHANGED instead of saving over the restore.
    db.prepare('UPDATE slide_decks SET name = ?, doc = ?, updated_at = ?, revision = revision + 1 WHERE id = ?').run(state.name || row.name, JSON.stringify(state.doc || { slides: [] }), now, id);
  } else if (type === 'widget') {
    // A revision saved while the config was stored double-encoded holds it as a JSON string; restore
    // the object it stands for (verify5-2), never the string, or publishing blanks the widget again.
    const config = require('./widget-config-input').configObject(state.config);
    db.prepare('UPDATE widgets SET draft_config = ? WHERE id = ?').run(JSON.stringify({ name: state.name, config: config || {} }), id);
  }

  const created = recordCurrent(db, type, id, { actor: { ...actor, kind: actor && actor.kind || 'restore' }, summary: `Restored from revision #${rev.rev_no}`, force: true });
  return { revision: created, restoredFrom: rev, dropped };
}

/** Does this resource have a draft that is not what players see? */
function hasDraft(db, type, id) {
  const table = TABLE[type];
  const row = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
  if (!row) return false;
  if (type === 'playlist') {
    if (row.status === 'draft') return true;
    // A published smart playlist whose rules now match something other than what is live has
    // unpublished changes too: that is how newly matching content in an approval-gated workspace
    // (which the auto-refresh will not put live) reaches review at all.
    if (row.smart_rules && row.published_snapshot) {
      const live = (parseJson(row.published_snapshot, []) || []).map((i) => i && i.content_id).join(',');
      const now = smartItemsState(db, row).map((i) => i.content_id).join(',');
      return live !== now;
    }
    return false;
  }
  if (type === 'slide_deck') return true;   // the doc is always the draft; its release is the playlist
  if (type === 'widget') return !!row.draft_config;
  if (type === 'layout') return !!row.draft_zones;
  if (type === 'content') return !!row.draft_json;
  return false;
}

function list(db, type, id) {
  return db.prepare(`SELECT r.*, u.email AS actor_email, u.name AS actor_name
                       FROM revisions r LEFT JOIN users u ON u.id = r.actor_user_id
                      WHERE r.resource_type = ? AND r.resource_id = ? ORDER BY r.rev_no DESC`).all(type, id);
}

function get(db, revisionId) {
  return db.prepare('SELECT * FROM revisions WHERE id = ?').get(revisionId) || null;
}

function lastPublished(db, type, id) {
  return db.prepare('SELECT * FROM revisions WHERE resource_type = ? AND resource_id = ? AND published_at IS NOT NULL ORDER BY published_at DESC, rev_no DESC LIMIT 1').get(type, id) || null;
}

module.exports = {
  namesIn, CONTENT_DRAFT_FIELDS, CONTENT_PLAYBACK_FIELDS, disposeDraftFiles,
  RESOURCE_TYPES, TABLE, HISTORY_DIR,
  captureState, captureLiveState, hashState, stable, record, recordCurrent, recordMissingIn, markPublished, baselineAll,
  retainContentFile, resolveFileRef, refExists, materializeRefs, historyDir, deleteHistoryRows, removeRetainedFiles, redactState, diffStates, diffFromLive, restoreToDraft, hasDraft, list, get, latest, lastPublished, parseJson,
};
