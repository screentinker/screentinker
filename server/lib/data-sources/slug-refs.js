'use strict';

/*
 * Where a data source's slug is written down, and renaming it there.
 *
 * ⚠️ A SLUG IS A NAME OTHER THINGS HOLD. Slides and widgets bind to a source by text, not by id:
 * `{{ds:menu.latte_price}}` in any string of a widget config (slides, tickers, text…), a menu
 * board's `source: { slug }`, and a template widget's data_source values + `ds_refs`. Renaming the
 * source used to leave all of them on the old name, and every one of those tags then rendered as
 * empty text with no warning anywhere. PUT /api/data-sources/:id now asks first (GET
 * /:id/references) and rewrites them when told to (`rewrite_tags: true`).
 *
 * Same workspace only: that is the only scope a slug resolves in (getWorkspaceDataMapSync).
 */

// Lazy, so rewriteConfig() can be unit-tested without opening a database.
const db = () => require('../../db/database').db;

const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// `{{ds:old.` and not `{{ds:old`: 'room' must not match the tags of 'room-b'.
const tagRe = (slug) => new RegExp(`\\{\\{ds:${escRe(slug)}\\.`, 'gi');
const sameSlug = (a, b) => typeof a === 'string' && a.toLowerCase() === String(b).toLowerCase();

/**
 * Rewrite one parsed widget config in place. Returns true when anything changed.
 * `dsParams`: for a template widget, the names of its data_source params (null = unknown, then a
 * value is only treated as a slug when ds_refs already lists it).
 */
function rewriteConfig(cfg, oldSlug, newSlug, dsParams = null) {
  if (!cfg || typeof cfg !== 'object') return false;
  let changed = false;
  const re = tagRe(oldSlug);
  const walk = (v) => {
    if (typeof v === 'string') {
      re.lastIndex = 0;
      if (!re.test(v)) return v;
      changed = true;
      return v.replace(tagRe(oldSlug), `{{ds:${newSlug}.`);
    }
    if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) v[i] = walk(v[i]); return v; }
    if (v && typeof v === 'object') { for (const k of Object.keys(v)) v[k] = walk(v[k]); return v; }
    return v;
  };
  walk(cfg);
  // Menu board (lib/menu-board.js): source: { slug }.
  if (cfg.source && typeof cfg.source === 'object' && sameSlug(cfg.source.slug, oldSlug)) { cfg.source.slug = newSlug; changed = true; }
  // Calendar widget (lib/calendar-widget.js): sources: [{ slug }].
  if (Array.isArray(cfg.sources)) {
    for (const s of cfg.sources) if (s && typeof s === 'object' && sameSlug(s.slug, oldSlug)) { s.slug = newSlug; changed = true; }
  }
  // Template widget (lib/templates/widget.js): values[param] = slug, ds_refs: [{ slug }].
  if (Array.isArray(cfg.ds_refs)) {
    const listed = cfg.ds_refs.some((r) => r && sameSlug(r.slug, oldSlug));
    if (listed && cfg.values && typeof cfg.values === 'object') {
      for (const k of Object.keys(cfg.values)) {
        if ((dsParams ? dsParams.includes(k) : true) && sameSlug(cfg.values[k], oldSlug)) { cfg.values[k] = newSlug; changed = true; }
      }
    }
    for (const r of cfg.ds_refs) if (r && sameSlug(r.slug, oldSlug)) { r.slug = newSlug; changed = true; }
  }
  return changed;
}

function referencesSlug(configText, slug) {
  if (!configText || !slug) return false;
  const s = String(configText).toLowerCase();
  const l = String(slug).toLowerCase();
  return s.includes(`{{ds:${l}.`) || s.includes(`"slug":"${l}"`);
}

function templateDsParams(cfg) {
  if (!cfg || !cfg.template) return null;
  try {
    const store = require('../templates/store');
    const installed = store.getInstalled(cfg.template);
    const env = installed && store.loadPackage(installed.sha256);
    if (!env) return null;
    return env.manifest.params.filter((p) => p.type === 'data_source').map((p) => p.name);
  } catch { return null; }
}

/** The widgets (live config or pending draft) in a workspace that use this slug. */
function findReferences(workspaceId, slug) {
  if (!workspaceId || !slug) return [];
  return db().prepare('SELECT id, name, widget_type, config, draft_config FROM widgets WHERE workspace_id = ?').all(workspaceId)
    .filter((w) => referencesSlug(w.config, slug) || referencesSlug(w.draft_config, slug))
    .map((w) => ({ id: w.id, name: w.name, widget_type: w.widget_type }));
}

/**
 * Point every reference to oldSlug at newSlug, in the live config and any pending draft. Returns
 * the ids of the widgets changed. Their revision is advanced so the screens pick the change up.
 */
function rewriteReferences(workspaceId, oldSlug, newSlug) {
  if (!workspaceId || !oldSlug || !newSlug || oldSlug === newSlug) return [];
  const rows = db().prepare('SELECT id, config, draft_config FROM widgets WHERE workspace_id = ?').all(workspaceId)
    .filter((w) => referencesSlug(w.config, oldSlug) || referencesSlug(w.draft_config, oldSlug));
  const changedIds = [];
  const upd = db().prepare("UPDATE widgets SET config = ?, draft_config = ?, updated_at = MAX(updated_at + 1, CAST(strftime('%s','now') AS INTEGER)) WHERE id = ?");
  db().transaction(() => {
    for (const w of rows) {
      let config = w.config;
      let draft = w.draft_config;
      let changed = false;
      try {
        const cfg = JSON.parse(w.config || '{}');
        if (rewriteConfig(cfg, oldSlug, newSlug, templateDsParams(cfg))) { config = JSON.stringify(cfg); changed = true; }
      } catch (_) { /* a config we cannot read is left as it is */ }
      if (w.draft_config) {
        try {
          const d = JSON.parse(w.draft_config);
          const dc = d && d.config && typeof d.config === 'object' ? d.config : null;
          if (dc && rewriteConfig(dc, oldSlug, newSlug, templateDsParams(dc))) { draft = JSON.stringify(d); changed = true; }
        } catch (_) { /* likewise */ }
      }
      if (changed) { upd.run(config, draft, w.id); changedIds.push(w.id); }
    }
    /*
     * Slide decks too: a deck's document is what its slides are published FROM, so a deck left on
     * the old slug would put the dead tags back on its next publish, and its data-source image
     * bindings (#940, `content_ds` / `background_ds`) would stop resolving in the editor at once.
     * Not counted in the return: the caller reports widgets.
     */
    let decks = [];
    let updDeck = null;
    const rewrittenDecks = [];   // { id, before, after }: the deck's updated_at around the rewrite
    try {
      decks = db().prepare('SELECT id, doc, updated_at FROM slide_decks WHERE workspace_id = ?').all(workspaceId).filter((d) => referencesSlug(d.doc, oldSlug));
      updDeck = db().prepare("UPDATE slide_decks SET doc = ?, updated_at = MAX(updated_at + 1, CAST(strftime('%s','now') AS INTEGER)), revision = revision + 1 WHERE id = ? AND workspace_id = ?");
    } catch (_) { decks = []; /* no deck table in a stripped test db */ }
    for (const d of decks) {
      try {
        const doc = JSON.parse(d.doc || '{}');
        if (rewriteConfig(doc, oldSlug, newSlug, [])) {
          updDeck.run(JSON.stringify(doc), d.id, workspaceId);
          const after = db().prepare('SELECT updated_at FROM slide_decks WHERE id = ?').get(d.id);
          if (after) rewrittenDecks.push({ id: d.id, before: d.updated_at, after: after.updated_at });
        }
      } catch (_) { /* a document we cannot read is left as it is */ }
    }
    /*
     * And a deck's translations (lib/sign-translate.js): each holds its own copy of the deck's
     * document, and approving one rebuilds its widgets FROM that copy, so a translation left on the
     * old slug put the dead tags back (an empty field on every screen in that language). The
     * source did not change in a way a translator has to look at, so staleness is kept (below).
     */
    let trans = [];
    let updTrans = null;
    try {
      trans = db().prepare('SELECT id, doc FROM sign_translations WHERE workspace_id = ?').all(workspaceId).filter((t) => referencesSlug(t.doc, oldSlug));
      updTrans = db().prepare("UPDATE sign_translations SET doc = ?, updated_at = MAX(updated_at + 1, CAST(strftime('%s','now') AS INTEGER)) WHERE id = ? AND workspace_id = ?");
    } catch (_) { trans = []; /* no translations table in a stripped test db */ }
    for (const t of trans) {
      try {
        const doc = JSON.parse(t.doc || '{}');
        if (rewriteConfig(doc, oldSlug, newSlug, [])) updTrans.run(JSON.stringify(doc), t.id, workspaceId);
      } catch (_) { /* a document we cannot read is left as it is */ }
    }
    /*
     * The deck rewrite above advanced the deck's updated_at, and a translation is reported stale
     * when its deck changed after source_rev (sign-translate present()). Only the slug changed, so
     * a translation that was current before the rename is moved forward with its deck and stays
     * current; one that was already stale stays stale.
     */
    if (rewrittenDecks.length) {
      try {
        const keep = db().prepare(`UPDATE sign_translations SET source_rev = ?
          WHERE source_deck_id = ? AND workspace_id = ? AND source_rev IS NOT NULL AND source_rev >= ?`);
        for (const d of rewrittenDecks) keep.run(d.after, d.id, workspaceId, d.before);
      } catch (_) { /* no translations table in a stripped test db */ }
    }
  })();
  return changedIds;
}

module.exports = { rewriteConfig, referencesSlug, findReferences, rewriteReferences };
