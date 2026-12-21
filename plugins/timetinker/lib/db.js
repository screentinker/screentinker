'use strict';

/*
 * TimeTinker's own SQLite database: one file in the plugin's data directory, never the main
 * ScreenTinker database. Opened with the host server's driver module when it can be found (so the
 * `ST_SQLITE_DRIVER=node` CI run uses node:sqlite here too), else better-sqlite3 resolved from the
 * server, else a clear error. Migrations are numbered, idempotent and run in one transaction each.
 */

const fs = require('fs');
const path = require('path');

const DB_FILE = 'timetinker.db';

function candidateDriverPaths() {
  const out = [];
  if (process.env.TIMETINKER_SQLITE_DRIVER) out.push(process.env.TIMETINKER_SQLITE_DRIVER);
  const main = require.main && require.main.filename ? path.dirname(require.main.filename) : null;
  if (main) out.push(path.join(main, 'db', 'sqlite-driver.js'), path.join(main, '..', 'db', 'sqlite-driver.js'));
  out.push(path.join(process.cwd(), 'db', 'sqlite-driver.js'));
  out.push(path.join(process.cwd(), 'server', 'db', 'sqlite-driver.js'));
  // A bundled copy: <repo>/plugins/timetinker/lib -> <repo>/server/db
  out.push(path.join(__dirname, '..', '..', '..', 'server', 'db', 'sqlite-driver.js'));
  return out;
}

let cachedDriver = null;
let cachedDriverPath = null;   // the module path, so a worker thread can open its own connection
function loadDriver() {
  if (cachedDriver) return cachedDriver;
  for (const p of candidateDriverPaths()) {
    try {
      if (!fs.existsSync(p)) continue;
      const mod = require(p);
      if (mod && typeof mod.Database === 'function') { cachedDriver = mod.Database; cachedDriverPath = require.resolve(p); return cachedDriver; }
    } catch { /* try the next one */ }
  }
  const searchFrom = [require.main && require.main.filename ? path.dirname(require.main.filename) : null, process.cwd(), path.join(process.cwd(), 'server')].filter(Boolean);
  try {
    const resolved = require.resolve('better-sqlite3', { paths: searchFrom });
    // security-ok(dynamic-require): resolved from fixed locations next to the running server (require.main, cwd, the bundled path); never request data
    cachedDriver = require(resolved);
    cachedDriverPath = resolved;
    return cachedDriver;
  } catch { /* fall through */ }
  throw new Error('TimeTinker could not find a SQLite driver (server/db/sqlite-driver.js or better-sqlite3)');
}

/* ------------------------------------------------------------------ migrations */

const MIGRATIONS = [
  // 1: the whole 1.0 schema.
  `
  CREATE TABLE IF NOT EXISTS campaigns (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    template TEXT NOT NULL DEFAULT 'blank',
    status TEXT NOT NULL DEFAULT 'draft',
    timezone TEXT NOT NULL DEFAULT 'UTC',
    opens_at INTEGER, closes_at INTEGER, reveal_at INTEGER, expires_at INTEGER,
    sealed_at INTEGER, revealed_at INTEGER, archived_at INTEGER,
    branding TEXT NOT NULL DEFAULT '{}',
    settings TEXT NOT NULL DEFAULT '{}',
    base_url TEXT NOT NULL DEFAULT '',
    demo INTEGER NOT NULL DEFAULT 0,
    rotation INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_tt_campaigns_ws ON campaigns(workspace_id, status);
  CREATE INDEX IF NOT EXISTS idx_tt_campaigns_due ON campaigns(status, reveal_at);
  CREATE INDEX IF NOT EXISTS idx_tt_campaigns_close ON campaigns(status, closes_at);

  CREATE TABLE IF NOT EXISTS questions (
    id TEXT PRIMARY KEY,
    campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL,
    text TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'message',
    position INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_tt_questions ON questions(campaign_id, position);

  CREATE TABLE IF NOT EXISTS participants (
    id TEXT PRIMARY KEY,
    campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL,
    key_hash TEXT NOT NULL,
    display_name TEXT NOT NULL DEFAULT '',
    submissions INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    last_at INTEGER NOT NULL,
    UNIQUE(campaign_id, key_hash)
  );

  CREATE TABLE IF NOT EXISTS submissions (
    id TEXT PRIMARY KEY,
    campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL,
    question_id TEXT REFERENCES questions(id) ON DELETE SET NULL,
    question_text TEXT NOT NULL DEFAULT '',
    participant_id TEXT REFERENCES participants(id) ON DELETE SET NULL,
    kind TEXT NOT NULL DEFAULT 'message',
    text TEXT NOT NULL,
    display_name TEXT NOT NULL DEFAULT '',
    visibility TEXT NOT NULL DEFAULT 'private',
    consent_public INTEGER NOT NULL DEFAULT 0,
    moderation TEXT NOT NULL DEFAULT 'pending',
    receipt_hash TEXT NOT NULL UNIQUE,
    dedupe_hash TEXT NOT NULL,
    request_id TEXT,
    created_at INTEGER NOT NULL,
    moderated_at INTEGER,
    UNIQUE(campaign_id, participant_id, request_id)
  );
  CREATE INDEX IF NOT EXISTS idx_tt_sub_mod ON submissions(campaign_id, moderation, created_at);
  CREATE INDEX IF NOT EXISTS idx_tt_sub_dedupe ON submissions(campaign_id, participant_id, dedupe_hash);
  CREATE INDEX IF NOT EXISTS idx_tt_sub_ws ON submissions(workspace_id);

  CREATE TABLE IF NOT EXISTS moderation_actions (
    id TEXT PRIMARY KEY,
    submission_id TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL,
    action TEXT NOT NULL,
    from_state TEXT NOT NULL,
    to_state TEXT NOT NULL,
    actor TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_tt_modact ON moderation_actions(submission_id, at);

  CREATE TABLE IF NOT EXISTS reveal_events (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    action TEXT NOT NULL,
    scheduled_for INTEGER NOT NULL,
    executed_at INTEGER NOT NULL,
    late_ms INTEGER NOT NULL DEFAULT 0,
    UNIQUE(target_type, target_id, action, scheduled_for)
  );
  CREATE INDEX IF NOT EXISTS idx_tt_reveal_ws ON reveal_events(workspace_id, executed_at);

  CREATE TABLE IF NOT EXISTS capsules (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    campaign_id TEXT REFERENCES campaigns(id) ON DELETE SET NULL,
    owner_user_id TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'personal',
    visibility TEXT NOT NULL DEFAULT 'private',
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    timezone TEXT NOT NULL DEFAULT 'UTC',
    reveal_at INTEGER, expires_at INTEGER,
    sealed_at INTEGER, revealed_at INTEGER, archived_at INTEGER,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_tt_capsules_owner ON capsules(workspace_id, owner_user_id);
  CREATE INDEX IF NOT EXISTS idx_tt_capsules_due ON capsules(status, reveal_at);

  CREATE TABLE IF NOT EXISTS capsule_entries (
    id TEXT PRIMARY KEY,
    capsule_id TEXT NOT NULL REFERENCES capsules(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'message',
    category TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL,
    author_label TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_tt_entries ON capsule_entries(capsule_id, created_at);

  CREATE TABLE IF NOT EXISTS entry_revisions (
    id TEXT PRIMARY KEY,
    entry_id TEXT NOT NULL REFERENCES capsule_entries(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    text TEXT NOT NULL,
    revised_at INTEGER NOT NULL,
    UNIQUE(entry_id, revision)
  );

  CREATE TABLE IF NOT EXISTS predictions (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    campaign_id TEXT REFERENCES campaigns(id) ON DELETE CASCADE,
    capsule_id TEXT REFERENCES capsules(id) ON DELETE CASCADE,
    source_type TEXT NOT NULL,
    source_id TEXT NOT NULL,
    original_text TEXT NOT NULL,
    author_label TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    expected_at INTEGER,
    UNIQUE(source_type, source_id)
  );
  CREATE INDEX IF NOT EXISTS idx_tt_pred ON predictions(workspace_id, campaign_id);

  CREATE TABLE IF NOT EXISTS outcomes (
    id TEXT PRIMARY KEY,
    prediction_id TEXT NOT NULL UNIQUE REFERENCES predictions(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL,
    actual_text TEXT NOT NULL,
    commentary TEXT NOT NULL DEFAULT '',
    verdict TEXT,
    recorded_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS votes (
    id TEXT PRIMARY KEY,
    prediction_id TEXT NOT NULL REFERENCES predictions(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL,
    category TEXT NOT NULL,
    voter_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE(prediction_id, voter_hash)
  );
  CREATE INDEX IF NOT EXISTS idx_tt_votes ON votes(prediction_id, category);

  CREATE TABLE IF NOT EXISTS physical_artifacts (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    serial TEXT NOT NULL,
    batch TEXT NOT NULL DEFAULT '',
    label TEXT NOT NULL DEFAULT '',
    claim_hash TEXT NOT NULL,
    claimed_at INTEGER,
    created_at INTEGER NOT NULL,
    UNIQUE(workspace_id, serial)
  );
  CREATE INDEX IF NOT EXISTS idx_tt_art_batch ON physical_artifacts(workspace_id, batch);

  CREATE TABLE IF NOT EXISTS artifact_links (
    id TEXT PRIMARY KEY,
    artifact_id TEXT NOT NULL REFERENCES physical_artifacts(id) ON DELETE CASCADE,
    workspace_id TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    campaign_id TEXT,
    linked_at INTEGER NOT NULL,
    UNIQUE(artifact_id, target_type, target_id)
  );

  CREATE TABLE IF NOT EXISTS delivery_queue (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    event_id TEXT NOT NULL REFERENCES reveal_events(id) ON DELETE CASCADE,
    channel TEXT NOT NULL,
    recipient TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    delivered_at INTEGER,
    UNIQUE(event_id, channel, recipient)
  );
  CREATE INDEX IF NOT EXISTS idx_tt_delivery ON delivery_queue(workspace_id, recipient, state);

  CREATE TABLE IF NOT EXISTS audit_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id TEXT NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL DEFAULT '',
    target_id TEXT NOT NULL DEFAULT '',
    detail TEXT NOT NULL DEFAULT '',
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_tt_audit ON audit_log(workspace_id, seq);
  `,
  // 2: keyset pagination of the display feed (every eligible entry reachable, F2). A partial index
  // over exactly the displayable rows, in display order, and the predictions cursor.
  `
  CREATE INDEX IF NOT EXISTS idx_tt_sub_display ON submissions(campaign_id, created_at, id)
    WHERE moderation = 'approved' AND consent_public = 1 AND visibility IN ('public_anonymous','public_attributed','event_display');
  CREATE INDEX IF NOT EXISTS idx_tt_pred_cursor ON predictions(campaign_id, created_at, id);
  `,
  // 3: the orphan sweep waits a grace period before deleting a missing workspace's data (A2).
  `
  CREATE TABLE IF NOT EXISTS orphan_watch (
    workspace_id TEXT PRIMARY KEY,
    first_missing_at INTEGER NOT NULL,
    last_checked_at INTEGER NOT NULL
  );
  `,
  // 4: what people wrote is never edited in place. A submission's text and an original prediction
  // can be inserted and deleted (moderation hides, retention deletes) but not rewritten, even by a bug.
  `
  CREATE TRIGGER IF NOT EXISTS tt_submission_text_immutable BEFORE UPDATE OF text, question_text, created_at ON submissions
    WHEN NEW.text IS NOT OLD.text OR NEW.question_text IS NOT OLD.question_text OR NEW.created_at IS NOT OLD.created_at
    BEGIN SELECT RAISE(ABORT, 'timetinker: submissions are immutable'); END;
  CREATE TRIGGER IF NOT EXISTS tt_prediction_original_immutable BEFORE UPDATE OF original_text, created_at, source_id ON predictions
    WHEN NEW.original_text IS NOT OLD.original_text OR NEW.created_at IS NOT OLD.created_at OR NEW.source_id IS NOT OLD.source_id
    BEGIN SELECT RAISE(ABORT, 'timetinker: original predictions are immutable'); END;
  `,
  // 5: reuse consent, separate from public display (P1). Every existing row gets 0: an entry written
  // before the question was asked never becomes portable. Consent can be withdrawn, never broadened,
  // and a visibility is what the author chose, so neither can be raised by any code path.
  `
  ALTER TABLE submissions ADD COLUMN consent_reuse INTEGER NOT NULL DEFAULT 0;
  CREATE TRIGGER IF NOT EXISTS tt_submission_consent_never_broadened BEFORE UPDATE OF consent_public, consent_reuse, visibility ON submissions
    WHEN NEW.consent_public > OLD.consent_public OR NEW.consent_reuse > OLD.consent_reuse OR NEW.visibility IS NOT OLD.visibility
    BEGIN SELECT RAISE(ABORT, 'timetinker: consent can be withdrawn, never broadened'); END;
  `,
];

const SCHEMA_VERSION = MIGRATIONS.length;

function migrate(db, { upTo = MIGRATIONS.length } = {}) {
  db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get();
  let current = row ? Number(row.value) : 0;
  if (current > SCHEMA_VERSION) {
    throw new Error(`timetinker.db is schema ${current}, newer than this plugin (${SCHEMA_VERSION}); refusing to downgrade`);
  }
  while (current < Math.min(upTo, SCHEMA_VERSION)) {
    const next = current + 1;
    const run = db.transaction(() => {
      db.exec(MIGRATIONS[next - 1]);
      db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(next));
    });
    run();
    current = next;
  }
  return current;
}

function open(dir, { file = DB_FILE } = {}) {
  const Database = loadDriver();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new Database(path.join(dir, file));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  db.pragma('secure_delete = ON');   // deleted text is overwritten, not left in free pages
  migrate(db);
  return db;
}

function openMemory() {
  const Database = loadDriver();
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  migrate(db);
  return db;
}

function driverPath() { loadDriver(); return cachedDriverPath; }

/*
 * A consistent copy of the live database (VACUUM INTO), SYNCHRONOUS: for command-line tools and
 * tests only. The running plugin takes its daily snapshot in a worker thread (lib/snapshot.js).
 */
function snapshotSync(db, dir, { keep = 7, now = Date.now(), log = () => {} } = {}) {
  try {
    const bdir = path.join(dir, 'snapshots');
    fs.mkdirSync(bdir, { recursive: true, mode: 0o700 });
    const stamp = new Date(now).toISOString().slice(0, 10);
    const target = path.join(bdir, `timetinker-${stamp}.db`);
    if (!fs.existsSync(target)) {
      db.prepare('VACUUM INTO ?').run(target);
      try { fs.chmodSync(target, 0o600); } catch { /* best effort */ }
    }
    const files = fs.readdirSync(bdir).filter((f) => /^timetinker-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
    for (const f of files.slice(0, Math.max(0, files.length - keep))) fs.unlinkSync(path.join(bdir, f));
    return target;
  } catch (e) {
    log('snapshot failed:', e && e.message);
    return null;
  }
}

module.exports = { open, openMemory, migrate, snapshotSync, SCHEMA_VERSION, DB_FILE, loadDriver, driverPath };
