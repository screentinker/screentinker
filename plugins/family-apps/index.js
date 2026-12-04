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
 *   /api/plugin-kiosk/family-apps/*   the wall / kiosk API, no login. Core checks the kiosk key
 *                                     (authenticate below) and the LAN fence before this file runs,
 *                                     and hands over req.kioskWorkspaceId. Small, fixed set of writes.
 *   data source "family-apps"         {{ds:slug.key}} for slides: tonight's dinner, notes, chore
 *                                     progress per person. Read-only.
 *
 * Storage: one JSON file per workspace under api.dataDir(), written atomically (temp + rename). The
 * workspace a request touches always comes from core (req.workspaceId, req.kioskWorkspaceId, the
 * data source's ctx.workspaceId), never from the request body or the URL.
 *
 * The coin ledger is APPEND-ONLY: entries are added, never edited or removed, and a mistake is put
 * right with a new entry (a reversal or an adjustment). There is no route that changes one.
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
  ledger: 20000,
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
});

const COLORS = Object.freeze(['blue', 'green', 'orange', 'purple', 'red', 'teal', 'pink', 'yellow', 'gray']);
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const KEY_RE = /^fk_[A-Za-z0-9_-]{43}$/;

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

/* ------------------------------------------------------------------ store */

function emptyState() {
  return {
    v: 1,
    settings: { timezone: defaultTimezone() },
    members: [],
    chores: [],
    rewards: [],
    ledger: [],
    redemptions: [],
    grocery: [],
    dinners: {},
    notes: [],
    kiosk: null,
  };
}

function createStore(dirFn) {
  let dir = null;
  const root = () => { if (!dir) dir = dirFn(); return dir; };
  const hash = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
  // Workspace ids are never used as file names directly: hashed, so no id can name a path.
  const fileOf = (ws) => path.join(root(), `ws-${hash('ws:' + ws).slice(0, 40)}.json`);
  const keysFile = () => path.join(root(), 'kiosk-keys.json');
  const cache = new Map(); // file -> { mtimeMs, size, data }

  function readJson(file, fallback) {
    let st;
    try { st = fs.statSync(file); } catch { return fallback(); }
    const c = cache.get(file);
    if (c && c.mtimeMs === st.mtimeMs && c.size === st.size) return structuredClone(c.data);
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    cache.set(file, { mtimeMs: st.mtimeMs, size: st.size, data });
    if (cache.size > 200) cache.delete(cache.keys().next().value);
    return structuredClone(data);
  }

  function writeJson(file, data) {
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    fs.renameSync(tmp, file);
    cache.delete(file);
  }

  function load(ws) {
    if (typeof ws !== 'string' || !ws) throw new HttpError(400, 'No workspace');
    const s = readJson(fileOf(ws), emptyState);
    // Fill anything a newer version added, so old files keep working.
    return { ...emptyState(), ...s, settings: { ...emptyState().settings, ...(s.settings || {}) } };
  }

  /*
   * Read, change, write. Synchronous from end to end, so two requests in this process can never
   * interleave between the read and the write. `fn` throws an HttpError to refuse (nothing written).
   */
  function mutate(ws, fn) {
    const s = load(ws);
    const out = fn(s);
    writeJson(fileOf(ws), s);
    return out;
  }

  function keyIndex() { return readJson(keysFile(), () => ({})); }
  function workspaceForKey(key) {
    if (typeof key !== 'string' || !KEY_RE.test(key)) return null;
    const ws = keyIndex()[hash('key:' + key)];
    if (typeof ws !== 'string') return null;
    // The workspace's own record must agree (a key revoked there is dead even if the index lags).
    const s = load(ws);
    return s.kiosk && s.kiosk.key_hash === hash('key:' + key) ? ws : null;
  }
  function setKey(ws, key) {
    const idx = keyIndex();
    for (const [h, w] of Object.entries(idx)) if (w === ws) delete idx[h];
    let h = null;
    if (key) { h = hash('key:' + key); idx[h] = ws; }
    writeJson(keysFile(), idx);
    return h;
  }

  return { load, mutate, workspaceForKey, setKey, fileOf };
}

/* ------------------------------------------------------------------ model */

const newId = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();

function today(s, now = new Date()) { return dateIn(s.settings.timezone, now); }

function findIn(list, id, what) {
  const item = list.find((x) => x.id === id);
  if (!item) throw notFound(what);
  return item;
}

function balances(s) {
  const out = {};
  for (const m of s.members) out[m.id] = 0;
  for (const e of s.ledger) if (Object.prototype.hasOwnProperty.call(out, e.member_id)) out[e.member_id] += e.amount;
  return out;
}

const reversedIds = (s) => new Set(s.ledger.filter((e) => e.kind === 'reversal').map((e) => e.ref));

/** The live (not reversed) chore credit for chore on date, or null. */
function choreCredit(s, choreId, date, reversed = reversedIds(s)) {
  return s.ledger.find((e) => e.kind === 'chore' && e.ref === choreId && e.date === date && !reversed.has(e.id)) || null;
}

function appendLedger(s, entry) {
  if (s.ledger.length >= LIMITS.ledger) {
    throw new HttpError(507, `The coin ledger is full (${LIMITS.ledger} entries).`);
  }
  const last = s.ledger[s.ledger.length - 1];
  const e = Object.freeze({
    id: newId(),
    seq: last ? last.seq + 1 : 1,
    at: nowIso(),
    member_id: entry.member_id,
    amount: entry.amount,
    kind: entry.kind,
    ref: entry.ref || null,
    date: entry.date || null,
    note: entry.note || '',
    by: entry.by,
  });
  s.ledger.push(e);
  return e;
}

function tickChore(s, choreId, by) {
  const chore = findIn(s.chores, choreId, 'Chore');
  if (!s.members.some((m) => m.id === chore.member_id)) throw notFound('Member');
  const date = today(s);
  if (!chore.days.includes(weekdayOf(date))) throw new HttpError(409, 'That chore is not on today\'s list');
  if (choreCredit(s, chore.id, date)) throw new HttpError(409, 'Already done today');
  return appendLedger(s, { member_id: chore.member_id, amount: chore.coins, kind: 'chore', ref: chore.id, date, note: chore.title, by });
}

function reverseEntry(s, entryId, note, by) {
  const e = findIn(s.ledger, entryId, 'Ledger entry');
  if (e.kind === 'reversal') throw new HttpError(409, 'A reversal cannot be reversed; add an adjustment instead');
  if (reversedIds(s).has(e.id)) throw new HttpError(409, 'Already reversed');
  return appendLedger(s, { member_id: e.member_id, amount: -e.amount, kind: 'reversal', ref: e.id, date: e.date, note, by });
}

function untickChore(s, choreId, by) {
  const date = today(s);
  const credit = choreCredit(s, choreId, date);
  if (!credit) throw new HttpError(409, 'Not done today');
  return reverseEntry(s, credit.id, 'Unticked', by);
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
    const bal = balances(s)[r.member_id] || 0;
    if (bal < r.cost) throw new HttpError(409, `Not enough coins (${bal} of ${r.cost})`);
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

/* ------------------------------------------------------------------ views */

/** Today's chores per person, with done flags. Shared by the dashboard, the wall and the data source. */
function todayBoard(s, now = new Date()) {
  const date = today(s, now);
  const wd = weekdayOf(date);
  const reversed = reversedIds(s);
  const doneToday = new Set(s.ledger.filter((e) => e.kind === 'chore' && e.date === date && !reversed.has(e.id)).map((e) => e.ref));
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
 * node_modules). Exact segments, ":name" params, nothing else.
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
        return res.status(out && out.status ? out.status : 200).json(out && out.status ? out.body : out);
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
  const who = (req) => `user:${req.user && req.user.id ? req.user.id : 'unknown'}`;
  const change = (req, fn) => {
    const ws = write(req);
    store.mutate(ws, fn);
    return dashboardState(store.load(ws));
  };
  const created = (body) => ({ status: 201, body });

  const ledgerRefused = () => { throw new HttpError(405, 'Ledger entries cannot be changed or removed; add a correction instead'); };

  return makeRouter([
    ['GET', '/state', (req) => dashboardState(store.load(read(req)))],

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
    // The person's ledger entries stay (append-only); their chores go with them.
    ['DELETE', '/members/:id', (req, p) => change(req, (s) => {
      const id = cleanId(p.id, 'Member');
      findIn(s.members, id, 'Member');
      s.members = s.members.filter((m) => m.id !== id);
      s.chores = s.chores.filter((c) => c.member_id !== id);
      for (const r of s.redemptions) if (r.member_id === id && r.status === 'pending') { r.status = 'denied'; r.decided_at = nowIso(); r.decided_by = who(req); }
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
    })],
    ['POST', '/chores/:id/done', (req, p) => change(req, (s) => { tickChore(s, cleanId(p.id, 'Chore'), who(req)); })],
    ['POST', '/chores/:id/undo', (req, p) => change(req, (s) => { untickChore(s, cleanId(p.id, 'Chore'), who(req)); })],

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
      requestReward(s, cleanId(b.member_id, 'Member'), cleanId(b.reward_id, 'Reward'), who(req));
    }))],
    ['POST', '/redemptions/:id/approve', (req, p) => change(req, (s) => { decideReward(s, cleanId(p.id, 'Request'), true, who(req)); })],
    ['POST', '/redemptions/:id/deny', (req, p) => change(req, (s) => { decideReward(s, cleanId(p.id, 'Request'), false, who(req)); })],

    // Ledger: append only. Corrections are new entries.
    ['POST', '/ledger', (req) => created(change(req, (s) => {
      const b = bodyOf(req);
      const member = findIn(s.members, cleanId(b.member_id, 'Member'), 'Member');
      const amount = cleanInt(b.amount, -LIMITS.adjust, LIMITS.adjust, 'amount');
      if (amount === 0) throw bad('amount cannot be 0');
      appendLedger(s, { member_id: member.id, amount, kind: 'adjust', note: cleanText(b.note, LIMITS.ledger_note, 'note'), by: who(req) });
    }))],
    ['POST', '/ledger/:id/reverse', (req, p) => created(change(req, (s) => {
      const note = cleanText(bodyOf(req).note, LIMITS.ledger_note, 'note', { required: false }) || 'Reversed';
      reverseEntry(s, cleanId(p.id, 'Ledger entry'), note, who(req));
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

    // The wall's key. Shown once, stored only as a hash. A new key replaces the old one.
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
 * The wall's doors. Core has already checked the key and the LAN fence; req.kioskWorkspaceId is the
 * only workspace this can touch. Deliberately small: tick / untick a chore today, ask for a reward
 * (a parent approves it in the dashboard), add or tick a grocery item.
 */
function kioskRoutes(store) {
  const ws = (req) => req.kioskWorkspaceId;
  const by = 'kiosk';
  const change = (req, fn) => { store.mutate(ws(req), fn); return wallState(store.load(ws(req))); };
  return makeRouter([
    ['GET', '/state', (req) => wallState(store.load(ws(req)))],
    ['POST', '/chores/:id/done', (req, p) => change(req, (s) => { tickChore(s, cleanId(p.id, 'Chore'), by); })],
    ['POST', '/chores/:id/undo', (req, p) => change(req, (s) => { untickChore(s, cleanId(p.id, 'Chore'), by); })],
    ['POST', '/redemptions', (req) => ({ status: 201, body: change(req, (s) => {
      const b = bodyOf(req);
      requestReward(s, cleanId(b.member_id, 'Member'), cleanId(b.reward_id, 'Reward'), by);
    }) })],
    ['POST', '/grocery', (req) => ({ status: 201, body: change(req, (s) => {
      if (s.grocery.length >= LIMITS.grocery) throw bad(`At most ${LIMITS.grocery} items`);
      s.grocery.push({ id: newId(), text: cleanText(bodyOf(req).text, LIMITS.grocery_text, 'item'), done: false, at: nowIso() });
    }) })],
    ['POST', '/grocery/:id/toggle', (req, p) => change(req, (s) => {
      const g = findIn(s.grocery, cleanId(p.id, 'Item'), 'Item');
      g.done = !g.done;
    })],
  ]);
}

/* ------------------------------------------------------------------ activate */

function activate(api) {
  const store = createStore(() => api.dataDir());

  api.registerRouter(dashboardRoutes(store, api.access));

  api.registerKioskRouter({
    router: kioskRoutes(store),
    authenticate(req) {
      const key = req.headers['x-family-key'];
      return typeof key === 'string' ? store.workspaceForKey(key) : null;
    },
    // Used only when neither the server nor the workspace LAN fence covers "screens".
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
}

module.exports = {
  activate,
  // For tests.
  _internal: { createStore, dataSourceValues, todayBoard, LIMITS, cleanText, dateIn, addDays, weekdayOf },
};
