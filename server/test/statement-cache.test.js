'use strict';

/*
 * db/statement-cache.js: one compiled statement per SQL string, with no state leaking between
 * callers. Run against BOTH drivers (better-sqlite3 and the node:sqlite façade), because the cache
 * relies on each one's `busy` and mode methods.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { installStatementCache, MAX_SQL_CHARS } = require('../db/statement-cache');

const drivers = [];
try { drivers.push(['better-sqlite3', require('better-sqlite3')]); } catch { /* not installed */ }
try { require('node:sqlite'); drivers.push(['node:sqlite', require('../db/sqlite-compat').Database]); } catch { /* old Node */ }

function fresh(Database, opts) {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)');
  db.exec("INSERT INTO t (name) VALUES ('a'), ('b'), ('c')");
  return installStatementCache(db, opts);
}

for (const [name, Database] of drivers) {
  test(`${name}: the same SQL is compiled once and reused`, () => {
    const db = fresh(Database);
    const a = db.prepare('SELECT name FROM t WHERE id = ?');
    const b = db.prepare('SELECT name FROM t WHERE id = ?');
    assert.equal(a, b);
    assert.equal(b.get(2).name, 'b');
    const s = db.statementCacheStats();
    assert.equal(s.misses, 1);
    assert.equal(s.hits, 1);
  });

  test(`${name}: a statement a caller plucks leaves the cache, and both callers get what they asked for`, () => {
    const db = fresh(Database);
    const sql = 'SELECT name FROM t WHERE id = ?';
    const kept = db.prepare(sql).pluck();         // e.g. a module-level `const getName = db.prepare(sql).pluck()`
    const other = db.prepare(sql);                // another call site, same SQL, wants rows
    assert.notEqual(kept, other);
    assert.deepEqual({ ...other.get(1) }, { name: 'a' }, 'the second caller is not handed a plucked statement');
    assert.equal(kept.get(1), 'a', 'the first caller keeps its plucked statement');
    assert.equal(db.prepare(sql), other, 'the unplucked one is the cached one now');
    assert.equal(db.statementCacheStats().detached, 1);
  });

  test(`${name}: a statement in the middle of iterate() is never handed out again`, () => {
    const db = fresh(Database);
    const sql = 'SELECT id FROM t ORDER BY id';
    const it = db.prepare(sql).iterate();
    assert.equal(it.next().value.id, 1);
    const during = db.prepare(sql);
    assert.deepEqual(during.all().map((r) => r.id), [1, 2, 3], 'a fresh statement runs while the first iterates');
    assert.deepEqual([...it].map((r) => r.id), [2, 3], 'the first iteration carries on where it was');
    const after = db.prepare(sql);
    assert.equal(after.busy === true, false);
    assert.deepEqual(after.all().map((r) => r.id), [1, 2, 3]);
  });

  test(`${name}: breaking out of a for...of frees the statement`, () => {
    const db = fresh(Database);
    const sql = 'SELECT id FROM t ORDER BY id';
    const s = db.prepare(sql);
    for (const row of s.iterate()) { if (row.id === 1) break; }
    assert.equal(s.busy === true, false);
    assert.equal(db.prepare(sql), s, 'the freed statement is reused');
  });

  test(`${name}: a write statement is reused and still writes`, () => {
    const db = fresh(Database);
    const ins = 'INSERT INTO t (name) VALUES (?)';
    db.prepare(ins).run('d');
    db.prepare(ins).run('e');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM t').get().n, 5);
    assert.equal(db.statementCacheStats().hits >= 1, true);
  });

  test(`${name}: bad SQL throws and is not cached; long generated SQL is compiled every time`, () => {
    const db = fresh(Database);
    assert.throws(() => db.prepare('SELEKT nope'));
    assert.throws(() => db.prepare('SELEKT nope'));
    const ids = Array.from({ length: 3000 }, (_, i) => i + 1).join(',');
    const long = `SELECT COUNT(*) AS n FROM t WHERE id IN (${ids})`;
    assert.ok(long.length > MAX_SQL_CHARS);
    assert.notEqual(db.prepare(long), db.prepare(long));
    assert.equal(db.statementCacheStats().size, 0);
  });

  test(`${name}: the cache is bounded, least recently used out first`, () => {
    const db = fresh(Database, { max: 3 });
    const q = (n) => `SELECT ${n} AS v`;
    const first = db.prepare(q(1));
    db.prepare(q(2)); db.prepare(q(3));
    db.prepare(q(1));                    // 1 is now the most recent
    db.prepare(q(4));                    // evicts 2
    assert.equal(db.statementCacheStats().size, 3);
    assert.equal(db.prepare(q(1)), first, '1 survived');
    assert.equal(db.statementCacheStats().evictions, 1);
  });

  test(`${name}: a schema change does not break a cached statement`, () => {
    const db = fresh(Database);
    const sql = 'SELECT * FROM t WHERE id = 1';
    assert.deepEqual(Object.keys(db.prepare(sql).get()), ['id', 'name']);
    db.exec('ALTER TABLE t ADD COLUMN extra TEXT');
    // better-sqlite3 and node:sqlite both re-prepare a statement whose schema changed (SQLITE_SCHEMA).
    assert.equal(db.prepare(sql).get().name, 'a');
  });
}

test('the app database installs the cache', () => {
  const src = require('node:fs').readFileSync(require.resolve('../db/database.js'), 'utf8');
  assert.match(src, /installStatementCache\(db\)/);
});
