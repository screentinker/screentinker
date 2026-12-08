'use strict';

/*
 * Compile each SQL string once and reuse the statement.
 *
 * Most queries in this server are written inline, `db.prepare(sql).get(...)`, so every call compiled
 * the SQL again. In a reconnect storm that compile step was 42% of the main thread's busy time
 * (profiled 2026-12-07: the playlist build, device:register, screen-share.guestEnabled and the
 * heartbeat were the biggest callers), on a path whose actual queries took 2%. Caching at
 * db.prepare fixes every call site at once instead of hoisting hundreds of statements by hand.
 *
 * Reusing a statement is safe as long as no state leaks between callers. A statement has three
 * kinds of state, and each is handled:
 *   - Modes (.pluck(), .raw(), .expand(), .safeIntegers()) are sticky. A statement whose mode a
 *     caller changes LEAVES the cache at that moment: it belongs to that caller from then on, and the
 *     next db.prepare of the same SQL compiles a fresh one. Nothing is reset behind anyone's back,
 *     so a caller that keeps `db.prepare(sql).pluck()` in a variable keeps a plucked statement.
 *   - An iteration in progress (.iterate()) makes a statement `busy`; better-sqlite3 refuses to run
 *     it again until the iteration ends. A busy statement is never handed out: the caller gets a
 *     fresh, uncached one.
 *   - Bound parameters (.bind()) are permanent. A bound statement also leaves the cache.
 *
 * SQL longer than MAX_SQL_CHARS (generated IN-lists and the like) is compiled every time, as
 * before, and the cache holds at most `max` statements, least recently used first out.
 *
 * Works with both drivers: better-sqlite3 and the node:sqlite façade in sqlite-compat.js, which
 * mirrors `busy` for its iterate().
 */

const MAX_SQL_CHARS = 8192;
const DEFAULT_MAX = 1000;
const MODE_METHODS = ['pluck', 'raw', 'expand', 'safeIntegers', 'bind'];

function installStatementCache(db, { max = DEFAULT_MAX } = {}) {
  if (db.statementCacheStats) return db;   // installed already
  const compile = db.prepare.bind(db);
  const cache = new Map();                  // sql -> statement, in least-recently-used order
  const stats = { hits: 0, misses: 0, uncached: 0, evictions: 0, detached: 0 };

  // Changing a statement's mode or binding takes it out of the shared cache for good.
  function detachOnChange(sql, stmt) {
    for (const m of MODE_METHODS) {
      const orig = stmt[m];
      if (typeof orig !== 'function') continue;
      stmt[m] = function (...args) {
        if (cache.get(sql) === stmt) { cache.delete(sql); stats.detached++; }
        return orig.apply(stmt, args);
      };
    }
  }

  db.prepare = function prepareCached(sql) {
    if (typeof sql !== 'string' || sql.length > MAX_SQL_CHARS) { stats.uncached++; return compile(sql); }
    const hit = cache.get(sql);
    if (hit) {
      if (hit.busy) { stats.uncached++; return compile(sql); }   // mid-iteration: hand out a fresh one
      cache.delete(sql); cache.set(sql, hit);                      // most recently used goes last
      stats.hits++;
      return hit;
    }
    const stmt = compile(sql);                                     // a syntax error throws here, uncached
    stats.misses++;
    detachOnChange(sql, stmt);
    cache.set(sql, stmt);
    if (cache.size > max) { cache.delete(cache.keys().next().value); stats.evictions++; }
    return stmt;
  };

  db.statementCacheStats = () => ({ size: cache.size, max, ...stats });
  db.clearStatementCache = () => { cache.clear(); };
  return db;
}

module.exports = { installStatementCache, MAX_SQL_CHARS, DEFAULT_MAX };
