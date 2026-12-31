'use strict';
/*
 * Preview a deck as it is in the editor: not saved, not published (#1344).
 *
 * The deck is published for real, to a new playlist with new widgets, inside a transaction that is ALWAYS undone. What the player
 * needs is taken out just before that and kept here for a while. So a preview goes through the same code as Publish and cannot
 * show something else, while no deck, playlist, screen or history entry changes.
 *
 * The slide pages are fetched like any widget page (GET /api/widgets/:id/render), by an id nobody can guess.
 */
const { v4: uuidv4 } = require('uuid');
const { db } = require('../db/database');
const deckLib = require('./slide-deck');

const TTL_MS = 30 * 60 * 1000, MAX = 100, MAX_PER_USER = 10;
const sessions = new Map();      // session id -> { deckId, userId, payload, widgets, used }
const widgets = new Map();       // widget id -> { row, session }

function drop(id) {
  const s = sessions.get(id);
  if (!s) return;
  for (const w of s.widgets) widgets.delete(w);
  sessions.delete(id);
}
function sweep() {
  const old = Date.now() - TTL_MS;
  for (const [id, s] of sessions) if (s.used < old) drop(id);
}
setInterval(sweep, 60 * 1000).unref();

/** The oldest go first: over the user's own share, then over everybody's. */
function makeRoom(userId) {
  sweep();
  const byAge = [...sessions].sort((a, b) => a[1].used - b[1].used);
  const own = byAge.filter(([, s]) => s.userId === userId);
  for (const [id] of own.slice(0, Math.max(0, own.length - MAX_PER_USER + 1))) drop(id);
  for (const [id] of byAge) { if (sessions.size < MAX) break; drop(id); }
}

const UNDO = Symbol('undo');
/** `aspect`: one of the deck's extra shapes, to play that layout instead of the main one. */
function create({ deck, doc, name, userId, aspect }) {
  const clean = deckLib.normalizeDeck(doc);
  for (const s of clean.slides) s.widget_id = null;      // never the widgets that play on screens
  let payload, rows;
  try {
    db.transaction(() => {
      const out = deckLib.publishDeck(db, { deck: { ...deck, name: name || deck.name, playlist_id: null }, doc: clean, userId, playlistId: null, publishedWidgetIds: [], publishedVariants: null });
      const shape = (aspect && out.publishedVariants[aspect]) || {};
      const ids = out.publishedWidgetIds.map((w) => shape[w] || w);
      // The items name the layout asked for, as a screen of that shape gets it (lib/slide-shapes.js).
      for (const [base, variant] of Object.entries(shape)) db.prepare('UPDATE playlist_items SET widget_id = ? WHERE playlist_id = ? AND widget_id = ?').run(variant, out.playlistId, base);
      rows = ids.map((w) => db.prepare('SELECT * FROM widgets WHERE id = ?').get(w)).filter(Boolean);
      payload = JSON.parse(JSON.stringify(require('../routes/playlists').previewPayload(db.prepare('SELECT * FROM playlists WHERE id = ?').get(out.playlistId), 'landscape')));
      throw UNDO;
    })();
  } catch (e) { if (e !== UNDO) throw e; }
  makeRoom(userId);
  const id = uuidv4();
  sessions.set(id, { deckId: deck.id, userId, payload, widgets: rows.map((r) => r.id), used: Date.now() });
  for (const row of rows) widgets.set(row.id, { row, session: id });
  return { id, slides: rows.length };
}

function get(id) {
  sweep();
  const s = sessions.get(id);
  if (s) s.used = Date.now();
  return s || null;
}

/** The widget row of a slide in a preview, for the render route, or undefined. */
function widget(id) {
  const w = widgets.get(id);
  return w && get(w.session) ? w.row : undefined;
}

module.exports = { create, get, widget, MAX, MAX_PER_USER, _sessions: sessions };
