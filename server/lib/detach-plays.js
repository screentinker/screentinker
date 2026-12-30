'use strict';

/*
 * Clears the link from an item's plays to the item, in small steps, giving the event loop back between them.
 * Call it just before deleting a content item or a widget.
 *
 * ⚠️ WHY NOT LEAVE IT TO `ON DELETE SET NULL`. That runs inside the DELETE, all at once, and rewrites
 * every play of the item still in raw (production: up to 258,000 for one item). A bulk delete on
 * 2026-12-27 wrote 400 MB of WAL in one transaction and froze the server for 23 s. The end state is the
 * same: the play rows stay, with their name, time and duration; only the link to the deleted item goes.
 * Plays that arrive meanwhile are few, and the DELETE itself still clears those. Never throws: this only
 * spreads out work the DELETE would do anyway, so when it cannot run the delete goes ahead without it.
 */
const STEP = {   // both lookups use a partial index (idx_play_logs_content_ref, idx_play_logs_widget_ref)
  content_id: 'UPDATE play_logs SET content_id = NULL WHERE id IN (SELECT id FROM play_logs WHERE content_id = ? LIMIT ?)',
  widget_id: 'UPDATE play_logs SET widget_id = NULL WHERE id IN (SELECT id FROM play_logs WHERE widget_id = ? LIMIT ?)',
};

async function detachPlays(db, column, id, { batch = 1000, sliceMs = 15 } = {}) {
  try {
    const step = db.prepare(STEP[column]);
    let since = Date.now();
    while (step.run(id, batch).changes === batch) {
      if (Date.now() - since >= sliceMs) { await new Promise((r) => setImmediate(r)); since = Date.now(); }
    }
  } catch (e) { console.warn(`[detach-plays] ${column}: ${e && e.message}; the delete does the rest`); }
}

module.exports = { detachPlays };
