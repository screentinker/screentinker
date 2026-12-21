'use strict';

// Only publish can establish ownership. Use the saved document for position, since
// slides can move between publishes and a widget's display name can be changed.
function slideWidgetSources(db, workspaceId, widgetIds) {
  const sources = new Map();
  if (!workspaceId || !widgetIds.length) return sources;
  const wanted = new Set(widgetIds);
  const decks = db.prepare(`
    SELECT id, name, doc, published_widget_ids FROM slide_decks
    WHERE workspace_id = ? AND EXISTS (
      SELECT 1 FROM json_each(CASE WHEN json_valid(published_widget_ids) THEN published_widget_ids ELSE '[]' END)
      WHERE value IN (SELECT value FROM json_each(?))
    )`).iterate(workspaceId, JSON.stringify([...wanted]));
  for (const deck of decks) {
    let slides, published;
    try {
      slides = JSON.parse(deck.doc).slides;
      published = JSON.parse(deck.published_widget_ids);
    } catch { continue; }
    if (!Array.isArray(slides) || !Array.isArray(published)) continue;
    const owned = new Set(published);
    slides.forEach((slide, index) => {
      const id = slide?.widget_id;
      if (!wanted.has(id) || !owned.has(id) || !slide.id) return;
      // Never guess the destination when more than one slide claims this widget.
      sources.set(id, sources.has(id) ? null : {
        deck_id: deck.id, deck_name: deck.name, slide_id: slide.id,
        number: index + 1, count: slides.length,
      });
    });
  }
  return sources;
}

module.exports = { slideWidgetSources };
