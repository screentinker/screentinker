'use strict';

/*
 * WHAT THE LOGS MAY SAY ABOUT A PERSON, AND WHAT DELETING THEIR ACCOUNT TAKES OUT OF THEM.
 *
 * Deleting an account erases the person's data (lib/user-deletion.js, routes/auth.js DELETE /me),
 * but the logs are kept for the organizations' audit: activity_log rows are unlinked (user_id NULL),
 * never removed. Their `details` text spelled out the person's address all the same: every
 * `auth:login_success` row was the address and nothing else, and admin actions about them
 * (`org:member_role_changed`, `admin_*`, `password_reset_for_user`, failed logins typed with it...)
 * named them by it. Version history (revisions.actor_label) and the SCIM provisioning log
 * (scim_events) did the same.
 *
 * Two halves:
 *  - personRef / maskEmail for NEW writes: a row names someone by account id plus the masked address
 *    ("user u-1 (p***@acme.test)", the form #1039 gave org:member_removed). The id is what an admin
 *    looks the person up by while the account exists; the masked form keeps the domain, which is
 *    what an audit reader needs once it does not.
 *  - scrubPerson for the deletion: every address the person is known to have had is replaced by its
 *    masked form wherever it is still spelled out, case-insensitively. The rows stay, with
 *    everything else in them.
 *
 * ⚠️ MATCHING IS BY WHOLE ADDRESS. "pam@acme.test" is also the tail of "dpam@acme.test", a
 * different person; a plain substring replace would rewrite THEIR entries. The pattern refuses a
 * match that a local-part character precedes, or that a domain character follows.
 */

const { maskEmail, normalizeEmail } = require('./org-removed');

/** How a log line names an account: its id, and the masked address when there is one. */
function personRef(id, email) {
  const addr = email ? normalizeEmail(email) : '';
  if (id && addr) return `user ${id} (${maskEmail(addr)})`;
  if (id) return `user ${id}`;
  return addr ? maskEmail(addr) : 'unknown user';
}

// Anything address-shaped, for finding the addresses a person used in their own older rows.
const ADDRESS_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const LOCAL_CH = 'A-Za-z0-9._%+\\-';
const reEscape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** One case-insensitive pattern matching any of `addrs` as a whole address. */
function addressPattern(addrs) {
  const sorted = [...addrs].sort((a, b) => b.length - a.length);   // longest first
  return new RegExp(`(?<![${LOCAL_CH}])(?:${sorted.map(reEscape).join('|')})(?![A-Za-z0-9-]|\\.[A-Za-z0-9])`, 'gi');
}

/** `text` with every address `re` matches replaced by its masked form. */
function maskMatches(text, re) {
  if (typeof text !== 'string' || !text) return text;
  re.lastIndex = 0;
  return text.replace(re, (m) => maskEmail(m));
}

// SQLite LIKE is case-insensitive for ASCII, so it is the cheap prefilter (a superset: it also
// catches "dpam@..." for "pam@..."); the pattern above then decides. % and _ are LIKE wildcards
// and _ is common in addresses, so both are escaped.
const likeArg = (addr) => '%' + addr.replace(/[\\%_]/g, '\\$&') + '%';

const isAddress = (s) => { const at = s.indexOf('@'); return at > 0 && at < s.length - 1; };

// Their own rows that recorded an address of theirs at the time (logins, email changes, a change
// they asked for and never confirmed), from before those rows were masked. An address changed long
// ago is still spelled out in other people's rows (a failed login typed with it), and this is the
// only place it is known from.
const OWN_ADDRESS_ACTIONS = ['auth:login_success', 'auth:email_changed', 'auth:email_change_requested'];

/**
 * Every address this account is known to have had, lowercased: the current one, a pending change,
 * a SCIM user name that is an address (`extra`: a caller that already removed the SCIM row passes
 * it), and the addresses its own login and email-change rows recorded.
 * Returns { all, shared }: `shared` leaves out an address that is ANOTHER account's now, and is
 * what may be masked in everybody's rows (masking it there would rewrite that person's entries);
 * `all` is masked in the person's OWN rows only.
 */
function knownAddresses(db, userId, have, extra = []) {
  const out = new Set();
  const add = (v) => {
    const e = normalizeEmail(v);
    if (e && isAddress(e)) out.add(e);
  };
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!u) return { all: out, shared: new Set() };
  add(u.email);
  for (const e of extra) add(e);
  if (u.pending_email) add(u.pending_email);
  if (have.has('scim_users')) {
    for (const r of db.prepare('SELECT user_name FROM scim_users WHERE user_id = ?').all(userId)) add(r.user_name);
  }
  if (have.has('activity_log')) {
    // idx_activity_log_user (user_id, created_at): only this person's rows are read.
    const rows = db.prepare(`SELECT details FROM activity_log WHERE user_id = ? AND action IN (${OWN_ADDRESS_ACTIONS.map(() => '?').join(',')})
                             AND details LIKE '%@%'`).all(userId, ...OWN_ADDRESS_ACTIONS);
    for (const r of rows) for (const m of String(r.details).match(ADDRESS_RE) || []) add(m);
  }
  // pending_email is a 3.0 column: an older or partial schema has only email.
  const hasPending = Object.prototype.hasOwnProperty.call(u, 'pending_email');
  const taken = hasPending
    ? db.prepare('SELECT 1 FROM users WHERE id != ? AND (lower(email) = ? OR lower(pending_email) = ?) LIMIT 1')
    : db.prepare('SELECT 1 FROM users WHERE id != ? AND lower(email) = ? LIMIT 1');
  const shared = new Set(out);
  for (const e of out) {
    if (e === normalizeEmail(u.email)) continue;   // unique: never another account's
    if (hasPending ? taken.get(userId, e, e) : taken.get(userId, e)) shared.delete(e);
  }
  return { all: out, shared };
}

/*
 * The text the scrub rewrites, per table: one scan each, whatever the number of addresses (the LIKE
 * patterns arrive as one JSON array), then an update by primary key of only the rows the whole-address
 * pattern really matches. Fixed statements: nothing variable reaches the SQL text.
 */
const SCRUB_SELECT = Object.freeze({
  activity_log: "SELECT id AS rid, details AS a, NULL AS b FROM activity_log WHERE EXISTS (SELECT 1 FROM json_each(?) j WHERE activity_log.details LIKE j.value ESCAPE '\\')",
  scim_events: "SELECT id AS rid, resource AS a, detail AS b FROM scim_events WHERE EXISTS (SELECT 1 FROM json_each(?) j WHERE scim_events.resource LIKE j.value ESCAPE '\\' OR scim_events.detail LIKE j.value ESCAPE '\\')",
  revisions: "SELECT id AS rid, actor_label AS a, NULL AS b FROM revisions WHERE EXISTS (SELECT 1 FROM json_each(?) j WHERE revisions.actor_label LIKE j.value ESCAPE '\\')",
});
// The usual case is one address: a plain LIKE is about three times cheaper than the json_each form.
const SCRUB_SELECT_ONE = Object.freeze({
  activity_log: "SELECT id AS rid, details AS a, NULL AS b FROM activity_log WHERE details LIKE ? ESCAPE '\\'",
  scim_events: "SELECT id AS rid, resource AS a, detail AS b FROM scim_events WHERE resource LIKE ? ESCAPE '\\' OR detail LIKE ? ESCAPE '\\'",
  revisions: "SELECT id AS rid, actor_label AS a, NULL AS b FROM revisions WHERE actor_label LIKE ? ESCAPE '\\'",
});
const SCRUB_UPDATE = Object.freeze({
  activity_log: 'UPDATE activity_log SET details = ? WHERE id = ?',
  scim_events: 'UPDATE scim_events SET resource = ?, detail = ? WHERE id = ?',
  revisions: 'UPDATE revisions SET actor_label = ? WHERE id = ?',
});

/** Mask the addresses in one table's text (SCRUB_SELECT / SCRUB_UPDATE). Returns how many rows changed. */
function scrubTable(db, table, addrs, re) {
  const likes = [...addrs].map(likeArg);
  const rows = likes.length === 1
    ? db.prepare(SCRUB_SELECT_ONE[table]).all(...(table === 'scim_events' ? [likes[0], likes[0]] : [likes[0]]))
    : db.prepare(SCRUB_SELECT[table]).all(JSON.stringify(likes));
  const upd = db.prepare(SCRUB_UPDATE[table]);
  let n = 0;
  for (const r of rows) {
    const a = maskMatches(r.a, re), b = maskMatches(r.b, re);
    if (a === r.a && b === r.b) continue;
    if (table === 'scim_events') upd.run(a, b, r.rid); else upd.run(a, r.rid);
    n++;
  }
  return n;
}

// The generic request audit (services/activity.js summarizeAction) wrote "name: <name>" for a
// platform admin creating an account (POST /api/admin/users); it no longer does. Older rows are
// found by the creation time of the account, which is when that request ran.
const CREATED_ROW_ACTION = 'POST /api/admin/users';
// The request's row is written when it finishes, just after the INSERT: a few seconds at most. Only
// the closest matching row is taken, so a namesake created minutes later keeps theirs.
const CREATED_ROW_WINDOW = [0, 10];

function scrubCreatedName(db, u) {
  const name = String(u.name || '').trim();
  if (!name || !Number.isFinite(Number(u.created_at))) return 0;
  const shown = name.length > 120 ? name.slice(0, 120) + '...' : name;
  const prefix = `name: ${shown}`;
  const at = Number(u.created_at);
  const rows = db.prepare('SELECT id, details, created_at FROM activity_log WHERE created_at BETWEEN ? AND ? AND action = ? ORDER BY created_at, id')
    .all(at + CREATED_ROW_WINDOW[0], at + CREATED_ROW_WINDOW[1], CREATED_ROW_ACTION);
  const upd = db.prepare('UPDATE activity_log SET details = ? WHERE id = ?');
  let n = 0;
  const hit = rows.find((r) => { const d = String(r.details || ''); return d === prefix || d.startsWith(prefix + ', '); });
  if (hit) { upd.run('name: [deleted account]' + String(hit.details).slice(prefix.length), hit.id); n++; }
  // Their own renames (PUT /api/auth/me, when the request audit covered it): their rows, by index.
  const own = db.prepare("SELECT id, details FROM activity_log WHERE user_id = ? AND action = 'PUT /api/auth/me' AND details LIKE 'name: %'").all(u.id);
  for (const r of own) {
    upd.run('name: [deleted account]', r.id);   // a profile update carries nothing else worth keeping
    n++;
  }
  return n;
}

/** Mask every address in `all` in the person's own activity rows (idx_activity_log_user). */
function scrubOwnRows(db, userId, all) {
  if (!all.size) return 0;
  const re = addressPattern(all);
  const upd = db.prepare('UPDATE activity_log SET details = ? WHERE id = ?');
  let n = 0;
  for (const r of db.prepare("SELECT id, details FROM activity_log WHERE user_id = ? AND details LIKE '%@%'").all(userId)) {
    const d = maskMatches(r.details, re);
    if (d !== r.details) { upd.run(d, r.id); n++; }
  }
  return n;
}

/**
 * The deletion half: mask every known address of `userId` in the logs that outlive the account.
 * Call it inside the deletion's transaction, BEFORE the account row and its workspaces go: it reads
 * the user's row and SCIM identities, and on a mesh primary the replication triggers only carry an
 * update to an activity_log row whose workspace_id is still set (lib/mesh/replication.js), so the
 * rewritten text reaches the replicas before purgeWorkspaces clears that column.
 * `have` is the set of existing table names; `extraAddresses` are addresses known to the caller only
 * (a SCIM user name whose row it already removed). Returns { addresses, activity_log, scim_events, revisions, names }.
 */
function scrubPerson(db, userId, have, { extraAddresses = [], batch = null } = {}) {
  const out = { addresses: 0, activity_log: 0, scim_events: 0, revisions: 0, names: 0 };
  const { all, shared: addrs } = knownAddresses(db, userId, have, extraAddresses);
  out.addresses = all.size;
  if (have.has('activity_log')) out.activity_log += scrubOwnRows(db, userId, all);
  // A batch of deletions (lib/account-cleanup.js) scans everybody's rows ONCE for all of them, after
  // the batch (scrubBatch): one full scan per account would stall the server for a minute on a big log.
  if (batch) { for (const a of addrs) batch.add(a); }
  else if (addrs.size) {
    const re = addressPattern(addrs);
    for (const t of Object.keys(SCRUB_SELECT)) if (have.has(t)) out[t] += scrubTable(db, t, addrs, re);
  }
  if (have.has('activity_log')) {
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (u) out.names = scrubCreatedName(db, u);
  }
  return out;
}

// The batch form: one pass over every row that has an '@' at all (instr is cheap), then the
// whole-address pattern of the batch in JS.
const BATCH_SELECT = Object.freeze({
  activity_log: "SELECT id AS rid, details AS a, NULL AS b FROM activity_log WHERE instr(details, '@') > 0",
  scim_events: "SELECT id AS rid, resource AS a, detail AS b FROM scim_events WHERE instr(resource, '@') > 0 OR instr(detail, '@') > 0",
  revisions: "SELECT id AS rid, actor_label AS a, NULL AS b FROM revisions WHERE instr(actor_label, '@') > 0",
});


/**
 * Mask every address in `addresses` (lowercased, gathered by scrubPerson's `batch`) wherever it is
 * still spelled out, in one scan per table. Run it in a transaction. Returns { table: rowsChanged }.
 */
function scrubBatch(db, addresses) {
  const out = {};
  if (!addresses || !addresses.size) return out;
  const have = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name));
  // The same whole-address pattern as a single delete: an RFC-legal local part (b'atch@, a/b@, ...)
  // is matched as the address it is, not cut where a narrower character class stops.
  const re = addressPattern(addresses);
  for (const t of Object.keys(BATCH_SELECT)) {
    if (!have.has(t)) continue;
    const upd = db.prepare(SCRUB_UPDATE[t]);
    let n = 0;
    for (const r of db.prepare(BATCH_SELECT[t]).all()) {   // .all(): no writes while a cursor is open
      const a = maskMatches(r.a, re), b = maskMatches(r.b, re);
      if (a === r.a && b === r.b) continue;
      if (t === 'scim_events') upd.run(a, b, r.rid); else upd.run(a, r.rid);
      n++;
    }
    out[t] = n;
  }
  return out;
}

/**
 * Batch deletions (lib/user-deletion.js with scrubBatch): the rows of workspaces this delete is about
 * to remove are masked NOW, while they still carry their workspace_id. Clearing that column hides a
 * later update from the mesh replication triggers (lib/mesh/replication.js), so the batch pass after
 * the loop would not reach a replica's copy of them. Indexed by idx_activity_log_ws_time.
 */
function scrubWorkspaceRows(db, wsIds, addresses) {
  if (!wsIds.length || !addresses.size) return 0;
  const re = addressPattern(addresses);
  const upd = db.prepare('UPDATE activity_log SET details = ? WHERE id = ?');
  let n = 0;
  for (let i = 0; i < wsIds.length; i += 500) {
    const chunk = wsIds.slice(i, i + 500);
    const rows = db.prepare(`SELECT id, details FROM activity_log WHERE workspace_id IN (${chunk.map(() => '?').join(',')}) AND instr(details, '@') > 0`).all(...chunk);
    for (const r of rows) {
      const d = maskMatches(r.details, re);
      if (d !== r.details) { upd.run(d, r.id); n++; }
    }
  }
  return n;
}

/*
 * ONE-TIME (db/database.js): stale-account cleanup rows written before this release listed the
 * addresses (`emails=a@x,b@y`), and cut the list at 1500 characters, so the last entry could be a
 * fragment no deletion can recognise as anyone's address. Every entry, and the cut fragment, is
 * masked once; new rows list `users=user <id> (a***@x)`. Returns the number of rows changed.
 */
const CLEANUP_ACTIONS = ['cleanup_stale_accounts', 'cleanup_stale_accounts_warned'];
function maskListEntry(item) {
  const v = item.trim();
  if (!v || v.includes('***')) return item;
  if (v.indexOf('@') > 0) return maskEmail(v);
  return `${v[0]}***`;
}
function maskLegacyCleanupLists(db) {
  const rows = db.prepare(`SELECT id, details FROM activity_log WHERE action IN (?, ?) AND details LIKE '%emails=%'`).all(...CLEANUP_ACTIONS);
  const upd = db.prepare('UPDATE activity_log SET details = ? WHERE id = ?');
  let n = 0;
  for (const r of rows) {
    const i = r.details.indexOf('emails=');
    const head = r.details.slice(0, i + 'emails='.length);
    const next = head + r.details.slice(head.length).split(',').map(maskListEntry).join(',');
    if (next !== r.details) { upd.run(next, r.id); n++; }
  }
  return n;
}

/*
 * READING: a reference to an account that still exists shows its live address again.
 *
 * Rows name people as "user <id> (p***@acme.test)". While that account exists, an admin who could
 * see who it is should not have to look the id up, so the activity view (services/activity.js
 * getActivity) and the SCIM events list swap the masked part for the live address, for viewers
 * `canSee` allows. Once the account is gone there is nothing to look up and the masked form stays.
 */
const REF_RE = /\buser ([A-Za-z0-9][A-Za-z0-9_.:-]{0,99}) \(([^()\s@]*\*\*\*@[^()\s]+)\)/g;

/** The account ids referenced in `texts` (personRef form). */
function referencedIds(texts) {
  const ids = new Set();
  for (const t of texts) {
    if (typeof t !== 'string' || !t.includes('***@')) continue;
    REF_RE.lastIndex = 0;
    for (const m of t.matchAll(REF_RE)) ids.add(m[1]);
  }
  return ids;
}

/**
 * Live { id: email } for the referenced accounts that exist and `canSee(id)` allows. One query per
 * 500 ids.
 */
function liveAddresses(db, ids, canSee = () => true) {
  const out = new Map();
  const list = [...ids].filter((id) => canSee(id));
  for (let i = 0; i < list.length; i += 500) {
    const chunk = list.slice(i, i + 500);
    for (const r of db.prepare(`SELECT id, email FROM users WHERE id IN (${chunk.map(() => '?').join(',')})`).all(...chunk)) {
      if (r.email) out.set(r.id, r.email);
    }
  }
  return out;
}

/*
 * Only rows the SERVER wrote with personRef are revealed, never a generic "METHOD /path" request row
 * or anything else whose text a user typed: a playlist named "user <id> (z***@z.z)" must not turn into
 * that person's live address. Inside these rows a reference is still only revealed when the live
 * address has the masked form stored there (first character and domain), so text an admin typed into
 * one (an organization name) cannot point it at somebody else.
 */
const REVEAL_ACTIONS = Object.freeze(new Set([
  'admin_create_user', 'admin_set_user_workspace', 'admin_enabled_email_alerts', 'admin_disabled_email_alerts',
  'admin_add_user_workspace', 'admin_set_user_workspace_role', 'admin_remove_user_workspace',
  'password_reset_for_user', 'delete_user', 'cleanup_stale_accounts', 'cleanup_stale_accounts_warned',
  'org:member_role_changed', 'org:ownership_transferred', 'org:member_removed',
  'workspace:member_role_changed', 'workspace:member_removed', 'workspace:member_left',
  'auth:login_failed', 'auth:login_locked',
]));
// The org SCIM events list (routes/org-scim.js): the acting admin, in these events' detail.
const REVEAL_SCIM_EVENTS = Object.freeze(new Set(['settings.enabled', 'settings.disabled', 'token.created', 'token.revoked']));

// Rows whose reference is always the first thing in the text: anything later in them was typed.
const REVEAL_AT_START = Object.freeze(new Set(['auth:login_failed', 'auth:login_locked']));

/**
 * `text` with each reference to an account in `live` whose live address fits the stored hint, showing
 * it. With `action` in REVEAL_AT_START only a reference at the very start counts.
 */
function revealRefs(text, live, action = null) {
  if (typeof text !== 'string' || !live.size || !text.includes('***@')) return text;
  const atStart = REVEAL_AT_START.has(action);
  REF_RE.lastIndex = 0;
  return text.replace(REF_RE, (m, id, hint, offset) => ((!atStart || offset === 0) && live.has(id) && maskEmail(live.get(id)) === hint.toLowerCase() ? `user ${id} (${live.get(id)})` : m));
}

module.exports = { personRef, maskEmail, addressPattern, maskMatches, knownAddresses, scrubPerson, scrubBatch, scrubWorkspaceRows, maskLegacyCleanupLists, referencedIds, liveAddresses, revealRefs, REVEAL_ACTIONS, REVEAL_SCIM_EVENTS };
