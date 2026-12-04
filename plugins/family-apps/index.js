'use strict';

/*
 * Family apps (#1010): chores with reward coins, a grocery list and weekly dinner planner, and a
 * notes board, for a family wall. Inspired by NetworkChuck's The Burrow (MIT); reimplemented for
 * ScreenTinker, no code copied.
 *
 * Three doors, one store:
 *   /api/plugins/family-apps/*        dashboard API. requireAuth + resolveTenancy (core); this file
 *                                     checks the role on every route (read: any member, write:
 *                                     workspace editor and up, the "parent" here).
 *   /api/plugin-kiosk/family-apps/*   the wall / kiosk API, no login. Core runs the rate limit, the
 *                                     16 KiB body cap, the LAN fence and the key check (authenticate
 *                                     below), confirms the workspace still exists, and hands over
 *                                     req.kioskWorkspaceId. Small, fixed set of writes.
 *   data source "family-apps"         {{ds:slug.key}} for slides: tonight's dinner, notes, chore
 *                                     progress per person. Read-only.
 *
 * Storage: one JSON file per workspace under api.dataDir() (see createStore). The workspace a request
 * touches always comes from core (req.workspaceId, req.kioskWorkspaceId, the data source's
 * ctx.workspaceId), never from the request body or the URL. A deleted workspace's file and wall key
 * go with it (hook workspace.deleted), and a sweep catches deletions made while the plugin was off.
 *
 * No account identifiers are stored: an entry made in the dashboard says "parent", one made on the
 * wall says "wall". So deleting an account leaves nothing of it here; the family data belongs to the
 * workspace and goes when the workspace goes.
 *
 * The coin ledger is APPEND-ONLY in meaning: no route edits or removes an entry, and a mistake is put
 * right with a new one (a reversal or an adjustment). To stay bounded, the oldest entries are rolled
 * into one carry-forward (checkpoint) entry per person, which keeps every balance exact.
 *
 * Single file on purpose: a plugin zip may carry only index.js server-side (docs/plugins.md).
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/* ------------------------------------------------------------------ limits */

const LIMITS = Object.freeze({
  members: 12,
  chores: 200,
  rewards: 50,
  ledgerMax: 1000,       // past this, the oldest entries roll into checkpoints...
  ledgerKeep: 800,       // ...leaving this many (plus one checkpoint per person)
  redemptionsKept: 500,
  pendingPerMember: 5,
  grocery: 200,
  notes: 30,
  dinnerDaysBack: 14,
  dinnerDaysAhead: 62,
  name: 40,
  title: 80,
  note: 280,
  grocery_text: 80,
  dinner: 120,
  ledger_note: 120,
  coins: 1000,
  cost: 100000,
  adjust: 10000,
  toggleMs: 2000,        // the wall may flip one chore or grocery item at most this often
});

const COLORS = Object.freeze(['blue', 'green', 'orange', 'purple', 'red', 'teal', 'pink', 'yellow', 'gray']);
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const KEY_RE = /^fk_[A-Za-z0-9_-]{43}$/;
const BY_PARENT = 'parent';
const BY_WALL = 'wall';

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (msg) => new HttpError(400, msg);
const notFound = (what) => new HttpError(404, `${what} not found`);

/* ------------------------------------------------------------------ input */

// Control characters out, whitespace collapsed, trimmed. Anything else is text, shown as text.
function cleanText(v, max, label, { required = true } = {}) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') throw bad(`${label} must be text`);
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim();
  if (required && !s) throw bad(`${label} is required`);
  if (s.length > max) throw bad(`${label} is longer than ${max} characters`);
  return s;
}

function cleanInt(v, min, max, label) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) {
    throw bad(`${label} must be a whole number from ${min} to ${max}`);
  }
  return n;
}

function cleanColor(v) {
  if (v === undefined || v === null || v === '') return 'blue';
  if (typeof v !== 'string' || !COLORS.includes(v)) throw bad(`color must be one of ${COLORS.join(', ')}`);
  return v;
}

function cleanDays(v) {
  if (v === undefined || v === null) return [0, 1, 2, 3, 4, 5, 6];
  if (!Array.isArray(v) || v.length > 7) throw bad('days must be a list of weekdays, 0 (Sunday) to 6');
  const out = [];
  for (const d of v) {
    const n = cleanInt(d, 0, 6, 'day');
    if (!out.includes(n)) out.push(n);
  }
  if (!out.length) throw bad('pick at least one day');
  return out.sort((a, b) => a - b);
}

function cleanTimezone(v) {
  const s = cleanText(v, 64, 'timezone');
  try { new Intl.DateTimeFormat('en-US', { timeZone: s }); } catch { throw bad('timezone is not a known time zone'); }
  return s;
}

function cleanId(v, what) {
  if (typeof v !== 'string' || !ID_RE.test(v)) throw notFound(what);
  return v;
}

function bodyOf(req) {
  const b = req.body;
  return b && typeof b === 'object' && !Array.isArray(b) ? b : {};
}

/* ------------------------------------------------------------------ dates */

function defaultTimezone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

/** YYYY-MM-DD for `now` in `tz`. */
function dateIn(tz, now) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}
function addDays(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
function weekdayOf(date) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
function validDate(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/* ------------------------------------------------------------------ ledger */

const newId = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();

function today(s, now = new Date()) { return dateIn(s.settings.timezone, now); }

function findIn(list, id, what) {
  const item = list.find((x) => x.id === id);
  if (!item) throw notFound(what);
  return item;
}

/** Ledger plus chores ticked and not yet committed. */
function balances(s) {
  const out = {};
  for (const m of s.members) out[m.id] = 0;
  const add = (id, n) => { if (Object.prototype.hasOwnProperty.call(out, id)) out[id] += n; };
  for (const e of s.ledger) add(e.member_id, e.amount);
  for (const t of s.ticks) add(t.member_id, t.coins);
  return out;
}

/** Ledger only: what has been committed. Rewards are approved against this, never against today's
 * ticks, which can still be unticked. */
function committedBalances(s) {
  const out = {};
  for (const m of s.members) out[m.id] = 0;
  for (const e of s.ledger) if (Object.prototype.hasOwnProperty.call(out, e.member_id)) out[e.member_id] += e.amount;
  return out;
}

const reversedIds = (s) => new Set(s.ledger.filter((e) => e.kind === 'reversal').map((e) => e.ref));

function appendLedger(s, entry) {
  const last = s.ledger[s.ledger.length - 1];
  const e = {
    id: newId(),
    seq: last ? last.seq + 1 : 1,
    at: entry.at || nowIso(),
    member_id: entry.member_id,
    amount: entry.amount,
    kind: entry.kind,
    ref: entry.ref || null,
    date: entry.date || null,
    note: entry.note || '',
    by: entry.by,
  };
  s.ledger.push(e);
  return e;
}

/*
 * A tick is not a ledger entry yet. Today's ticks sit in s.ticks, where the wall can untick them
 * (a child's mis-tap) without writing anything to the ledger, and the next day they are committed as
 * `chore` entries. So the wall can add at most one ledger entry per chore per day, however often it
 * flips a box. Returns true when something was committed.
 */
function commitTicks(s, now = new Date()) {
  if (!s.ticks.length) return false;
  const t = today(s, now);
  const old = s.ticks.filter((k) => k.date < t);
  if (!old.length) return false;
  for (const k of old) {
    appendLedger(s, { member_id: k.member_id, amount: k.coins, kind: 'chore', ref: k.chore_id, date: k.date, note: k.title, by: k.by, at: k.at });
  }
  s.ticks = s.ticks.filter((k) => k.date >= t);
  rollLedger(s);
  return true;
}

/*
 * Bounded, and still append-only in meaning: past ledgerMax entries, the oldest ones are replaced by
 * one `checkpoint` entry per person carrying their exact sum forward. A prefix is rolled (by seq), so
 * a reversal is never kept while its target goes: the target is always older. Entries rolled away can
 * no longer be reversed one by one; an adjustment corrects them. Checkpoints cannot be reversed.
 */
function rollLedger(s) {
  if (s.ledger.length <= LIMITS.ledgerMax) return 0;
  const cut = s.ledger.length - LIMITS.ledgerKeep;
  const rolled = s.ledger.slice(0, cut);
  const lastRolled = rolled[rolled.length - 1];
  const sums = new Map();
  for (const e of rolled) sums.set(e.member_id, (sums.get(e.member_id) || 0) + e.amount);
  const upTo = String(lastRolled.at).slice(0, 10);
  const checkpoints = [...sums.entries()].filter(([, n]) => n !== 0).map(([memberId, n]) => ({
    id: newId(), seq: lastRolled.seq, at: nowIso(), member_id: memberId, amount: n, kind: 'checkpoint',
    ref: null, date: null, note: `Carried forward from ${rolled.length} earlier entries, up to ${upTo}`, by: 'system',
  }));
  s.ledger = [...checkpoints, ...s.ledger.slice(cut)];
  return rolled.length;
}

function tickChore(s, choreId, by) {
  const chore = findIn(s.chores, choreId, 'Chore');
  if (!s.members.some((m) => m.id === chore.member_id)) throw notFound('Member');
  const date = today(s);
  if (!chore.days.includes(weekdayOf(date))) throw new HttpError(409, 'That chore is not on today\'s list');
  if (s.ticks.some((k) => k.chore_id === chore.id && k.date === date)) throw new HttpError(409, 'Already done today');
  const k = { chore_id: chore.id, member_id: chore.member_id, coins: chore.coins, title: chore.title, date, at: nowIso(), by };
  s.ticks.push(k);
  return k;
}

function untickChore(s, choreId) {
  const date = today(s);
  const i = s.ticks.findIndex((k) => k.chore_id === choreId && k.date === date);
  if (i < 0) throw new HttpError(409, 'Not done today');
  s.ticks.splice(i, 1);
}

function reverseEntry(s, entryId, note, by) {
  const e = findIn(s.ledger, entryId, 'Ledger entry');
  if (e.kind === 'reversal') throw new HttpError(409, 'A reversal cannot be reversed; add an adjustment instead');
  if (e.kind === 'checkpoint') throw new HttpError(409, 'A carried-forward balance cannot be reversed; add an adjustment instead');
  if (reversedIds(s).has(e.id)) throw new HttpError(409, 'Already reversed');
  return appendLedger(s, { member_id: e.member_id, amount: -e.amount, kind: 'reversal', ref: e.id, date: e.date, note, by });
}

function requestReward(s, memberId, rewardId, by) {
  const member = findIn(s.members, memberId, 'Member');
  const reward = findIn(s.rewards, rewardId, 'Reward');
  const pending = s.redemptions.filter((r) => r.member_id === member.id && r.status === 'pending').length;
  if (pending >= LIMITS.pendingPerMember) throw new HttpError(409, 'Too many requests waiting for a parent');
  const r = {
    id: newId(), member_id: member.id, reward_id: reward.id, title: reward.title, cost: reward.cost,
    status: 'pending', requested_at: nowIso(), requested_by: by, decided_at: null, decided_by: null, ledger_id: null,
  };
  s.redemptions.push(r);
  // Decided requests beyond the cap are dropped oldest first; the coins they moved stay in the ledger.
  if (s.redemptions.length > LIMITS.redemptionsKept) {
    const i = s.redemptions.findIndex((x) => x.status !== 'pending');
    if (i >= 0) s.redemptions.splice(i, 1);
  }
  return r;
}

function decideReward(s, id, approve, by) {
  const r = findIn(s.redemptions, id, 'Request');
  if (r.status !== 'pending') throw new HttpError(409, `Already ${r.status}`);
  if (approve) {
    if (!s.members.some((m) => m.id === r.member_id)) throw notFound('Member');
    const bal = committedBalances(s)[r.member_id] || 0;
    if (bal < r.cost) {
      const pending = (balances(s)[r.member_id] || 0) - bal;
      throw new HttpError(409, `Not enough coins (${bal} of ${r.cost})` + (pending > 0 ? `; ${pending} more from today's chores count from tomorrow` : ''));
    }
    const e = appendLedger(s, { member_id: r.member_id, amount: -r.cost, kind: 'reward', ref: r.id, note: r.title, by });
    r.ledger_id = e.id;
  }
  r.status = approve ? 'approved' : 'denied';
  r.decided_at = nowIso();
  r.decided_by = by;
  return r;
}

function pruneDinners(s) {
  const t = today(s);
  const lo = addDays(t, -LIMITS.dinnerDaysBack);
  for (const d of Object.keys(s.dinners)) if (d < lo) delete s.dinners[d];
}

/* ------------------------------------------------------------------ store */

function emptyState(ws) {
  return {
    v: 1,
    ws: ws || null,          // which workspace this file is (orphan sweep, key index rebuild)
    settings: { timezone: defaultTimezone() },
    members: [],
    chores: [],
    rewards: [],
    ledger: [],
    ticks: [],
    redemptions: [],
    grocery: [],
    dinners: {},
    notes: [],
    kiosk: null,
  };
}

/*
 * One JSON file per workspace, plus kiosk-keys.json (key hash -> workspace).
 *
 * MEMORY FIRST. The process keeps each workspace it has touched. A request changes the copy in memory
 * (synchronously, so two requests can never interleave between read and write) and the file is
 * written afterwards, asynchronously and coalesced: a burst of requests is one write, and the disk
 * never blocks the event loop. Each write is temp file, fsync, rename, so a crash leaves the old file
 * or the new one, never a torn one; at worst it loses the last moment's changes. Files stay small
 * because everything in them is bounded (the ledger by rollLedger). Only workspaces with nothing
 * waiting to be written are dropped from memory.
 */
function createStore(dirFn, { log = (...a) => console.warn('[plugin:family-apps]', ...a), flushDelayMs = 50 } = {}) {
  let dir = null;
  const root = () => { if (!dir) dir = dirFn(); return dir; };
  const hash = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
  // Workspace ids are never file names: hashed, so no id can name a path.
  const fileOf = (ws) => path.join(root(), `ws-${hash('ws:' + ws).slice(0, 40)}.json`);
  const keysFile = () => path.join(root(), 'kiosk-keys.json');
  const WS_FILE = /^ws-[0-9a-f]{40}\.json$/;
  const MAX_CACHED = 500;
  const mem = new Map();        // file -> data; null = deleted (a tombstone until the file is gone)
  const dirty = new Set();
  const writing = new Map();    // file -> Promise
  let timer = null;

  async function writeAtomic(file, text) {
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    const fh = await fs.promises.open(tmp, 'w', 0o600);
    try { await fh.writeFile(text); await fh.sync(); } finally { await fh.close(); }
    await fs.promises.rename(tmp, file);
  }

  async function flushOne(file) {
    while (writing.has(file)) await writing.get(file);
    if (!dirty.has(file)) return;
    dirty.delete(file);
    const data = mem.get(file);
    const job = (async () => {
      try {
        if (data === null) {
          await fs.promises.rm(file, { force: true });
          // The tombstone stays until memory is trimmed, so a later read cannot recreate the file.
        } else if (data !== undefined) {
          if (file === keysFile()) {
            // The last good index is kept as .bak, so a damaged index never strands every wall.
            try { await fs.promises.copyFile(file, file + '.bak'); } catch { /* first write */ }
          }
          await writeAtomic(file, JSON.stringify(data));
        }
      } catch (e) {
        log('could not save', path.basename(file) + ':', e && e.message);
        dirty.add(file);
        schedule();
      }
    })();
    writing.set(file, job);
    try { await job; } finally { writing.delete(file); }
  }

  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    return Promise.all([...dirty].map(flushOne)).then(trim);
  }
  function schedule() {
    if (timer) return;
    timer = setTimeout(() => { timer = null; flush(); }, flushDelayMs);
    if (timer.unref) timer.unref();
  }
  function trim() {
    if (mem.size <= MAX_CACHED) return;
    for (const f of [...mem.keys()]) {
      if (mem.size <= MAX_CACHED) break;
      if (!dirty.has(f) && !writing.has(f) && f !== keysFile()) mem.delete(f);
    }
  }
  function markDirty(file) { dirty.add(file); schedule(); }

  function readFile(file) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return undefined; throw e; }
    return JSON.parse(text);
  }

  function normalise(raw, ws) {
    const e = emptyState(ws);
    const out = { ...e, ...(raw || {}), settings: { ...e.settings, ...((raw && raw.settings) || {}) } };
    out.ws = ws;
    if (!Array.isArray(out.ticks)) out.ticks = [];
    return out;
  }

  /** The live state (changed only through mutate). A damaged file throws: that workspace answers 500. */
  function live(ws) {
    if (typeof ws !== 'string' || !ws) throw new HttpError(400, 'No workspace');
    const file = fileOf(ws);
    // Deleted (a tombstone until the file is gone, or after): an empty state that is never stored,
    // so nothing between the delete and the flush can bring the file back.
    if (mem.has(file) && mem.get(file) === null) return emptyState(ws);
    let s = mem.get(file);
    if (!s) {
      s = normalise(readFile(file), ws);
      mem.set(file, s);
      trim();
    }
    if (commitTicks(s)) markDirty(file);
    return s;
  }

  function load(ws) { return structuredClone(live(ws)); }

  /** `fn` changes a working copy; a throw (an HttpError to refuse) changes nothing. */
  function mutate(ws, fn) {
    if (mem.has(fileOf(ws)) && mem.get(fileOf(ws)) === null) throw new HttpError(404, 'Workspace not found');
    const work = structuredClone(live(ws));
    const out = fn(work);
    rollLedger(work);
    mem.set(fileOf(ws), work);
    markDirty(fileOf(ws));
    return out;
  }

  /* ---- wall keys ---- */

  let keys = null;
  function wsFiles() {
    try { return fs.readdirSync(root()).filter((n) => WS_FILE.test(n)).map((n) => path.join(root(), n)); } catch { return []; }
  }
  function rebuildKeys() {
    const idx = {};
    for (const f of wsFiles()) {
      try {
        const d = mem.get(f) || readFile(f);
        if (d && typeof d.ws === 'string' && d.kiosk && typeof d.kiosk.key_hash === 'string') idx[d.kiosk.key_hash] = d.ws;
      } catch { /* that workspace's wall stays off */ }
    }
    return idx;
  }
  const isIndex = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  function keyIndex() {
    if (keys) return keys;
    const file = keysFile();
    let idx;
    try {
      idx = readFile(file) || {};
      if (!isIndex(idx)) throw new Error('not an object');
    } catch (e) {
      // Fail closed for THIS file only: logged, the damaged copy set aside, the last good copy used,
      // else rebuilt from the workspace files (each holds its own key hash). Every key is still
      // checked against its workspace file, so an old copy cannot revive a rotated key.
      log('kiosk-keys.json is damaged, recovering it:', e && e.message);
      try { fs.renameSync(file, `${file}.damaged-${Date.now()}`); } catch { /* */ }
      try { idx = readFile(file + '.bak'); } catch { idx = null; }
      if (!isIndex(idx)) idx = rebuildKeys();
      markDirty(file);
    }
    keys = idx;
    mem.set(file, idx);
    return idx;
  }
  function setKey(ws, key) {
    const idx = { ...keyIndex() };
    for (const [h, w] of Object.entries(idx)) if (w === ws) delete idx[h];
    let h = null;
    if (key) { h = hash('key:' + key); idx[h] = ws; }
    keys = idx;
    mem.set(keysFile(), idx);
    markDirty(keysFile());
    return h;
  }
  function workspaceForKey(key) {
    if (typeof key !== 'string' || !KEY_RE.test(key)) return null;
    const h = hash('key:' + key);
    const ws = keyIndex()[h];
    if (typeof ws !== 'string') return null;
    const st = live(ws);
    return st.kiosk && st.kiosk.key_hash === h ? ws : null;
  }

  /* ---- lifecycle ---- */

  /** Everything held for a workspace: its file and its wall key. */
  function deleteWorkspace(ws) {
    if (typeof ws !== 'string' || !ws) return;
    if (Object.values(keyIndex()).includes(ws)) setKey(ws, null);
    mem.set(fileOf(ws), null);
    markDirty(fileOf(ws));
  }

  /*
   * Files whose workspace is gone (deleted while this plugin was off or not loaded). `exists(ws)`
   * returns true, false, or null when it cannot tell; only a definite false deletes.
   */
  function sweep(exists) {
    let n = 0;
    for (const f of wsFiles()) {
      let d;
      try { d = mem.get(f) || readFile(f); } catch { continue; }
      if (!d || typeof d.ws !== 'string') continue;
      let alive;
      try { alive = exists(d.ws); } catch { alive = null; }
      if (alive === false) { deleteWorkspace(d.ws); n++; }
    }
    return n;
  }

  return { load, mutate, workspaceForKey, setKey, deleteWorkspace, sweep, flush, fileOf, keysFile };
}

/* ------------------------------------------------------------------ views */

/** Today's chores per person, with done flags. Shared by the dashboard, the wall and the data source. */
function todayBoard(s, now = new Date()) {
  const date = today(s, now);
  const wd = weekdayOf(date);
  const doneToday = new Set(s.ticks.filter((k) => k.date === date).map((k) => k.chore_id));
  const bal = balances(s);
  return {
    date,
    members: s.members.map((m) => {
      const chores = s.chores
        .filter((c) => c.member_id === m.id && c.days.includes(wd))
        .map((c) => ({ id: c.id, title: c.title, coins: c.coins, done: doneToday.has(c.id) }));
      const done = chores.filter((c) => c.done).length;
      return {
        id: m.id, name: m.name, color: m.color, coins: bal[m.id] || 0,
        chores, done, total: chores.length,
        pending: s.redemptions.filter((r) => r.member_id === m.id && r.status === 'pending').length,
      };
    }),
  };
}

function dashboardState(s) {
  const board = todayBoard(s);
  const t = board.date;
  return {
    today: t,
    tonight_dinner: s.dinners[t] || '',
    settings: s.settings,
    members: s.members,
    chores: s.chores,
    rewards: s.rewards,
    board: board.members,
    balances: balances(s),
    committed: committedBalances(s),   // what a reward can be approved against
    ticks: s.ticks,
    ledger: s.ledger.slice(-200).reverse(),
    ledger_total: s.ledger.length,
    reversed: [...reversedIds(s)],
    redemptions: s.redemptions.slice().reverse(),
    grocery: s.grocery,
    dinners: s.dinners,
    notes: s.notes,
    kiosk: s.kiosk ? { enabled: true, created_at: s.kiosk.created_at } : { enabled: false },
    limits: LIMITS,
    colors: COLORS,
  };
}

/** The whole family record of a workspace, for "download my family data". No key hash. */
function exportState(s) {
  const out = structuredClone(s);
  delete out.kiosk;
  return { format: 'screentinker-family-apps', version: 1, exported_at: nowIso(), kiosk_key_set: !!s.kiosk, data: out };
}

function wallState(s) {
  const board = todayBoard(s);
  const t = board.date;
  return {
    today: t,
    tonight_dinner: s.dinners[t] || '',
    tomorrow_dinner: s.dinners[addDays(t, 1)] || '',
    week: Array.from({ length: 7 }, (_, i) => { const d = addDays(t, i); return { date: d, dinner: s.dinners[d] || '' }; }),
    members: board.members,
    rewards: s.rewards.map((r) => ({ id: r.id, title: r.title, cost: r.cost })),
    grocery: s.grocery.map((g) => ({ id: g.id, text: g.text, done: g.done })),
    notes: s.notes.map((n) => ({ id: n.id, text: n.text, color: n.color })),
  };
}

/** The {{ds:slug.key}} values. Flat, scalar, keys [a-z0-9_]. */
function dataSourceValues(s, config = {}, now = new Date()) {
  const clamp = (v, lo, hi, d) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  const maxMembers = clamp(config.max_members, 1, LIMITS.members, 6);
  const maxNotes = clamp(config.max_notes, 1, LIMITS.notes, 6);
  const board = todayBoard(s, now);
  const t = board.date;
  const out = {
    today: t,
    tonight_dinner: s.dinners[t] || '',
    tomorrow_dinner: s.dinners[addDays(t, 1)] || '',
    notes_count: s.notes.length,
    notes_text: s.notes.map((n) => n.text).join(' · '),
    grocery_count: s.grocery.filter((g) => !g.done).length,
    grocery_list: s.grocery.filter((g) => !g.done).slice(0, 30).map((g) => g.text).join(', '),
    members_count: board.members.length,
    chores_total: board.members.reduce((a, m) => a + m.total, 0),
    chores_done: board.members.reduce((a, m) => a + m.done, 0),
    rewards_pending: s.redemptions.filter((r) => r.status === 'pending').length,
  };
  out.chores_left = out.chores_total - out.chores_done;
  for (let i = 0; i < 7; i++) out[`dinner_${i}`] = s.dinners[addDays(t, i)] || '';
  for (let i = 0; i < maxNotes; i++) out[`note_${i + 1}`] = s.notes[i] ? s.notes[i].text : '';
  for (let i = 0; i < maxMembers; i++) {
    const m = board.members[i];
    const k = `member_${i + 1}_`;
    out[k + 'name'] = m ? m.name : '';
    out[k + 'coins'] = m ? m.coins : '';
    out[k + 'done'] = m ? m.done : '';
    out[k + 'total'] = m ? m.total : '';
    out[k + 'progress'] = m ? `${m.done}/${m.total}` : '';
    out[k + 'percent'] = m ? (m.total ? Math.round((m.done / m.total) * 100) : 100) : '';
    out[k + 'chores_left'] = m ? m.chores.filter((c) => !c.done).map((c) => c.title).join(', ') : '';
  }
  return out;
}

/* ------------------------------------------------------------------ routing */

/*
 * A tiny router: core mounts whatever function we hand it, and plugins cannot count on `express`
 * being resolvable from their own folder (a data-dir install sits outside the server's
 * node_modules). Exact segments, ":name" params, nothing else. A handler returns the JSON body, or
 * { status, body, headers }.
 */
function makeRouter(routes) {
  const compiled = routes.map(([method, pattern, handler]) => ({
    method, handler, parts: pattern.split('/').filter(Boolean),
  }));
  return function router(req, res, next) {
    const segs = String(req.path || '/').split('/').filter(Boolean);
    let pathMatched = false;
    for (const r of compiled) {
      if (r.parts.length !== segs.length) continue;
      const params = {};
      let ok = true;
      for (let i = 0; i < segs.length; i++) {
        if (r.parts[i].startsWith(':')) {
          let v;
          try { v = decodeURIComponent(segs[i]); } catch { ok = false; break; }
          params[r.parts[i].slice(1)] = v;
        } else if (r.parts[i] !== segs[i]) { ok = false; break; }
      }
      if (!ok) continue;
      pathMatched = true;
      if (r.method !== req.method) continue;
      try {
        const out = r.handler(req, params);
        const wrapped = out && out.status && Object.prototype.hasOwnProperty.call(out, 'body');
        if (wrapped && out.headers) for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
        return res.status(wrapped ? out.status : 200).json(wrapped ? out.body : out);
      } catch (e) {
        if (e instanceof HttpError) return res.status(e.status).json({ error: e.message });
        console.warn('[plugin:family-apps]', e && e.message);
        return res.status(500).json({ error: 'Something went wrong' });
      }
    }
    if (pathMatched) return res.status(405).json({ error: 'Method not allowed' });
    return next();
  };
}

/* ------------------------------------------------------------------ dashboard API */

function dashboardRoutes(store, access) {
  const read = (req) => {
    if (!req.workspaceId) throw new HttpError(400, 'Pick a workspace first');
    if (!access.canRead(req)) throw new HttpError(403, 'No access to this workspace');
    return req.workspaceId;
  };
  const write = (req) => {
    const ws = read(req);
    if (!access.canWrite(req)) throw new HttpError(403, 'Only a workspace editor (a parent) can change this');
    return ws;
  };
  const by = BY_PARENT;
  const change = (req, fn) => {
    const ws = write(req);
    store.mutate(ws, fn);
    return dashboardState(store.load(ws));
  };
  const created = (body) => ({ status: 201, body });

  const ledgerRefused = () => { throw new HttpError(405, 'Ledger entries cannot be changed or removed; add a correction instead'); };

  return makeRouter([
    ['GET', '/state', (req) => dashboardState(store.load(read(req)))],

    // "Download my family data": everything this plugin holds for the workspace, as JSON. Editors
    // only (it names the children). Plugin data is not in the organization export (docs/plugins.md).
    ['GET', '/export', (req) => ({
      status: 200,
      headers: { 'Content-Disposition': 'attachment; filename="family-apps.json"', 'Cache-Control': 'no-store' },
      body: exportState(store.load(write(req))),
    })],

    ['PUT', '/settings', (req) => change(req, (s) => {
      const b = bodyOf(req);
      if (b.timezone !== undefined) s.settings.timezone = cleanTimezone(b.timezone);
    })],

    // Members
    ['POST', '/members', (req) => created(change(req, (s) => {
      const b = bodyOf(req);
      if (s.members.length >= LIMITS.members) throw bad(`At most ${LIMITS.members} people`);
      s.members.push({ id: newId(), name: cleanText(b.name, LIMITS.name, 'name'), color: cleanColor(b.color) });
    }))],
    ['PATCH', '/members/:id', (req, p) => change(req, (s) => {
      const m = findIn(s.members, cleanId(p.id, 'Member'), 'Member');
      const b = bodyOf(req);
      if (b.name !== undefined) m.name = cleanText(b.name, LIMITS.name, 'name');
      if (b.color !== undefined) m.color = cleanColor(b.color);
    })],
    // The person's ledger entries stay (append-only); their chores and today's ticks go with them.
    ['DELETE', '/members/:id', (req, p) => change(req, (s) => {
      const id = cleanId(p.id, 'Member');
      findIn(s.members, id, 'Member');
      s.members = s.members.filter((m) => m.id !== id);
      s.chores = s.chores.filter((c) => c.member_id !== id);
      s.ticks = s.ticks.filter((k) => k.member_id !== id);
      for (const r of s.redemptions) if (r.member_id === id && r.status === 'pending') { r.status = 'denied'; r.decided_at = nowIso(); r.decided_by = by; }
    })],

    // Chores
    ['POST', '/chores', (req) => created(change(req, (s) => {
      const b = bodyOf(req);
      if (s.chores.length >= LIMITS.chores) throw bad(`At most ${LIMITS.chores} chores`);
      const member = findIn(s.members, cleanId(b.member_id, 'Member'), 'Member');
      s.chores.push({
        id: newId(), member_id: member.id, title: cleanText(b.title, LIMITS.title, 'title'),
        coins: cleanInt(b.coins, 1, LIMITS.coins, 'coins'), days: cleanDays(b.days),
      });
    }))],
    ['PATCH', '/chores/:id', (req, p) => change(req, (s) => {
      const c = findIn(s.chores, cleanId(p.id, 'Chore'), 'Chore');
      const b = bodyOf(req);
      if (b.title !== undefined) c.title = cleanText(b.title, LIMITS.title, 'title');
      if (b.coins !== undefined) c.coins = cleanInt(b.coins, 1, LIMITS.coins, 'coins');
      if (b.days !== undefined) c.days = cleanDays(b.days);
      if (b.member_id !== undefined) c.member_id = findIn(s.members, cleanId(b.member_id, 'Member'), 'Member').id;
    })],
    ['DELETE', '/chores/:id', (req, p) => change(req, (s) => {
      const id = cleanId(p.id, 'Chore');
      findIn(s.chores, id, 'Chore');
      s.chores = s.chores.filter((c) => c.id !== id);
      s.ticks = s.ticks.filter((k) => k.chore_id !== id);
    })],
    ['POST', '/chores/:id/done', (req, p) => change(req, (s) => { tickChore(s, cleanId(p.id, 'Chore'), by); })],
    ['POST', '/chores/:id/undo', (req, p) => change(req, (s) => { untickChore(s, cleanId(p.id, 'Chore')); })],

    // Rewards
    ['POST', '/rewards', (req) => created(change(req, (s) => {
      const b = bodyOf(req);
      if (s.rewards.length >= LIMITS.rewards) throw bad(`At most ${LIMITS.rewards} rewards`);
      s.rewards.push({ id: newId(), title: cleanText(b.title, LIMITS.title, 'title'), cost: cleanInt(b.cost, 1, LIMITS.cost, 'cost') });
    }))],
    ['PATCH', '/rewards/:id', (req, p) => change(req, (s) => {
      const r = findIn(s.rewards, cleanId(p.id, 'Reward'), 'Reward');
      const b = bodyOf(req);
      if (b.title !== undefined) r.title = cleanText(b.title, LIMITS.title, 'title');
      if (b.cost !== undefined) r.cost = cleanInt(b.cost, 1, LIMITS.cost, 'cost');
    })],
    ['DELETE', '/rewards/:id', (req, p) => change(req, (s) => {
      const id = cleanId(p.id, 'Reward');
      findIn(s.rewards, id, 'Reward');
      s.rewards = s.rewards.filter((r) => r.id !== id);
    })],

    // Redemptions: requested here or on the wall, approved or denied only here.
    ['POST', '/redemptions', (req) => created(change(req, (s) => {
      const b = bodyOf(req);
      requestReward(s, cleanId(b.member_id, 'Member'), cleanId(b.reward_id, 'Reward'), by);
    }))],
    ['POST', '/redemptions/:id/approve', (req, p) => change(req, (s) => { decideReward(s, cleanId(p.id, 'Request'), true, by); })],
    ['POST', '/redemptions/:id/deny', (req, p) => change(req, (s) => { decideReward(s, cleanId(p.id, 'Request'), false, by); })],

    // Ledger: append only. Corrections are new entries.
    ['POST', '/ledger', (req) => created(change(req, (s) => {
      const b = bodyOf(req);
      const member = findIn(s.members, cleanId(b.member_id, 'Member'), 'Member');
      const amount = cleanInt(b.amount, -LIMITS.adjust, LIMITS.adjust, 'amount');
      if (amount === 0) throw bad('amount cannot be 0');
      appendLedger(s, { member_id: member.id, amount, kind: 'adjust', note: cleanText(b.note, LIMITS.ledger_note, 'note'), by });
    }))],
    ['POST', '/ledger/:id/reverse', (req, p) => created(change(req, (s) => {
      const note = cleanText(bodyOf(req).note, LIMITS.ledger_note, 'note', { required: false }) || 'Reversed';
      reverseEntry(s, cleanId(p.id, 'Ledger entry'), note, by);
    }))],
    ['PUT', '/ledger/:id', ledgerRefused],
    ['PATCH', '/ledger/:id', ledgerRefused],
    ['DELETE', '/ledger/:id', ledgerRefused],
    ['DELETE', '/ledger', ledgerRefused],

    // Grocery list
    ['POST', '/grocery', (req) => created(change(req, (s) => {
      if (s.grocery.length >= LIMITS.grocery) throw bad(`At most ${LIMITS.grocery} items`);
      s.grocery.push({ id: newId(), text: cleanText(bodyOf(req).text, LIMITS.grocery_text, 'item'), done: false, at: nowIso() });
    }))],
    ['PATCH', '/grocery/:id', (req, p) => change(req, (s) => {
      const g = findIn(s.grocery, cleanId(p.id, 'Item'), 'Item');
      const b = bodyOf(req);
      if (b.text !== undefined) g.text = cleanText(b.text, LIMITS.grocery_text, 'item');
      if (b.done !== undefined) g.done = b.done === true;
    })],
    ['DELETE', '/grocery/:id', (req, p) => change(req, (s) => {
      const id = cleanId(p.id, 'Item');
      findIn(s.grocery, id, 'Item');
      s.grocery = s.grocery.filter((g) => g.id !== id);
    })],
    ['POST', '/grocery/clear-done', (req) => change(req, (s) => { s.grocery = s.grocery.filter((g) => !g.done); })],

    // Dinner planner, one line per date. Empty text clears the day.
    ['PUT', '/dinners/:date', (req, p) => change(req, (s) => {
      if (!validDate(p.date)) throw bad('date must be YYYY-MM-DD');
      const t = today(s);
      if (p.date < addDays(t, -LIMITS.dinnerDaysBack) || p.date > addDays(t, LIMITS.dinnerDaysAhead)) {
        throw bad(`Plan dinners from ${LIMITS.dinnerDaysBack} days ago to ${LIMITS.dinnerDaysAhead} days ahead`);
      }
      const text = cleanText(bodyOf(req).text, LIMITS.dinner, 'dinner', { required: false });
      if (text) s.dinners[p.date] = text; else delete s.dinners[p.date];
      pruneDinners(s);
    })],

    // Notes board
    ['POST', '/notes', (req) => created(change(req, (s) => {
      if (s.notes.length >= LIMITS.notes) throw bad(`At most ${LIMITS.notes} notes`);
      const b = bodyOf(req);
      s.notes.push({ id: newId(), text: cleanText(b.text, LIMITS.note, 'note'), color: cleanColor(b.color || 'yellow'), at: nowIso() });
    }))],
    ['PATCH', '/notes/:id', (req, p) => change(req, (s) => {
      const n = findIn(s.notes, cleanId(p.id, 'Note'), 'Note');
      const b = bodyOf(req);
      if (b.text !== undefined) n.text = cleanText(b.text, LIMITS.note, 'note');
      if (b.color !== undefined) n.color = cleanColor(b.color);
    })],
    ['DELETE', '/notes/:id', (req, p) => change(req, (s) => {
      const id = cleanId(p.id, 'Note');
      findIn(s.notes, id, 'Note');
      s.notes = s.notes.filter((n) => n.id !== id);
    })],

    // The wall's key. Shown once, stored only as a hash. A new key replaces (rotates) the old one.
    ['POST', '/kiosk-key', (req) => {
      const ws = write(req);
      const key = 'fk_' + crypto.randomBytes(32).toString('base64url');
      const h = store.setKey(ws, key);
      store.mutate(ws, (s) => { s.kiosk = { key_hash: h, created_at: nowIso() }; });
      return { status: 201, body: { key, state: dashboardState(store.load(ws)) } };
    }],
    ['DELETE', '/kiosk-key', (req) => {
      const ws = write(req);
      store.mutate(ws, (s) => { s.kiosk = null; });
      store.setKey(ws, null);
      return dashboardState(store.load(ws));
    }],
  ]);
}

/* ------------------------------------------------------------------ kiosk API */

/*
 * The wall's doors. Core has already run the rate limit, the body cap, the LAN fence and the key
 * check; req.kioskWorkspaceId is the only workspace this can touch. Deliberately small: tick or
 * untick a chore today, ask for a reward (a parent approves it in the dashboard), add or tick a
 * grocery item. One chore or item flips at most once per LIMITS.toggleMs.
 */
function kioskRoutes(store) {
  const ws = (req) => req.kioskWorkspaceId;
  const lastToggle = new Map();
  const debounce = (req, id) => {
    const key = `${ws(req)}|${id}`;
    const now = Date.now();
    const last = lastToggle.get(key);
    if (last && now - last < LIMITS.toggleMs) throw new HttpError(429, 'Too fast, try again in a moment');
    lastToggle.delete(key);
    lastToggle.set(key, now);
    if (lastToggle.size > 10000) {
      for (const [k, t] of lastToggle) { if (now - t < LIMITS.toggleMs) break; lastToggle.delete(k); }
    }
  };
  const change = (req, fn) => { store.mutate(ws(req), fn); return wallState(store.load(ws(req))); };
  return makeRouter([
    ['GET', '/state', (req) => wallState(store.load(ws(req)))],
    ['POST', '/chores/:id/done', (req, p) => { const id = cleanId(p.id, 'Chore'); debounce(req, id); return change(req, (s) => { tickChore(s, id, BY_WALL); }); }],
    ['POST', '/chores/:id/undo', (req, p) => { const id = cleanId(p.id, 'Chore'); debounce(req, id); return change(req, (s) => { untickChore(s, id); }); }],
    ['POST', '/redemptions', (req) => ({ status: 201, body: change(req, (s) => {
      const b = bodyOf(req);
      requestReward(s, cleanId(b.member_id, 'Member'), cleanId(b.reward_id, 'Reward'), BY_WALL);
    }) })],
    ['POST', '/grocery', (req) => ({ status: 201, body: change(req, (s) => {
      if (s.grocery.length >= LIMITS.grocery) throw bad(`At most ${LIMITS.grocery} items`);
      s.grocery.push({ id: newId(), text: cleanText(bodyOf(req).text, LIMITS.grocery_text, 'item'), done: false, at: nowIso() });
    }) })],
    ['POST', '/grocery/:id/toggle', (req, p) => {
      const id = cleanId(p.id, 'Item');
      debounce(req, id);
      return change(req, (s) => { const g = findIn(s.grocery, id, 'Item'); g.done = !g.done; });
    }],
  ]);
}

/* ------------------------------------------------------------------ activate */

// FAMILY_APPS_SWEEP_MS: the first sweep's delay after boot (tests shorten it).
const SWEEP_FIRST_MS = Number(process.env.FAMILY_APPS_SWEEP_MS) || 30 * 1000;
const SWEEP_EVERY_MS = 6 * 60 * 60 * 1000;

function activate(api) {
  const store = createStore(() => api.dataDir(), { log: (...a) => api.log(...a) });

  api.registerRouter(dashboardRoutes(store, api.access));

  api.registerKioskRouter({
    router: kioskRoutes(store),
    authenticate(req) {
      const key = req.headers['x-family-key'];
      return typeof key === 'string' ? store.workspaceForKey(key) : null;
    },
    // Used only when neither the server nor the workspace LAN fence covers "screens". Core accepts
    // only private, link-local and loopback ranges here.
    trustedNetworks() {
      const v = (api.getSettings() || {}).kiosk_networks;
      return typeof v === 'string' && v.trim() ? v : null;
    },
  });

  api.registerDataSource({
    type: 'family-apps',
    async resolve(config, ctx) {
      if (!ctx || !ctx.workspaceId) throw new Error('family-apps needs a workspace');
      return dataSourceValues(store.load(ctx.workspaceId), config || {}, ctx.now || new Date());
    },
  });

  // Pending writes reach the disk before the process exits (SIGTERM / SIGINT).
  api.onShutdown(() => store.flush());

  // The family goes with its workspace: the file and the wall key.
  api.on('workspace.deleted', ({ workspace_id: id }) => { store.deleteWorkspace(id); });

  // And workspaces deleted while this plugin was off. Not from activate() itself (it must return at
  // once): a little after boot, then every few hours.
  const runSweep = () => {
    try {
      const n = store.sweep((id) => api.workspaceExists(id));
      if (n) api.log(`removed the family data of ${n} deleted workspace(s)`);
    } catch (e) { api.log('sweep failed:', e && e.message); }
  };
  const first = setTimeout(runSweep, SWEEP_FIRST_MS);
  if (first.unref) first.unref();
  const every = setInterval(runSweep, SWEEP_EVERY_MS);
  if (every.unref) every.unref();
}

module.exports = {
  activate,
  // For tests.
  _internal: { committedBalances, createStore, dataSourceValues, todayBoard, rollLedger, commitTicks, balances, appendLedger, emptyState, LIMITS, cleanText, dateIn, addDays, weekdayOf },
};
