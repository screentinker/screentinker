'use strict';

/*
 * The media a slide widget shows, so a screen can hold it for offline playback.
 *
 * A slide's page references its photos and clips by URL (routes/widgets.js imageResolverFor), never
 * inline. Until this existed the playlist payload said nothing about them: every player's offline
 * cache was built from playlist items, a widget item was skipped, and a slide's pictures and videos
 * streamed from the server each time. With the network gone the slide's words stayed up and every
 * picture on it went blank.
 *
 * slideContentIds() is what the RENDERER would resolve (lib/slide-render.js: photo, lettering and
 * video elements, the background photo and background video), read through normalizeSlide so the
 * two can never disagree about what a slide contains. slideMediaFor() turns those ids into the
 * fields every player already caches a playlist item by (content_id, filepath, content_rev,
 * mime_type), held to the same workspace rule the renderer is: a slide only ever shows media its
 * own workspace owns.
 */
const { normalizeSlide } = require('./slide-render');

// Element kinds whose content_id the renderer turns into a URL. 'video' is listed ahead of the kind
// itself landing: an element normalised as something else never carries a rendered reference.
const MEDIA_KINDS = new Set(['image', 'lettering', 'video']);
// Bounds the payload whatever the config says. The ceiling from lib/slide-limits.js (#1277), like
// the renderer's element bound: the instance limit is checked on write, so a slide published under
// a higher SLIDE_MAX_ELEMENTS keeps every picture cached offline after the limit is lowered.
const MAX_REFS = require('./slide-limits').CEILING.refs;

function slideContentIds(rawConfig) {
  let slide;
  try { slide = normalizeSlide(rawConfig); } catch (_) { return []; }
  const out = [];
  const add = (id) => { if (typeof id === 'string' && id && !out.includes(id) && out.length < MAX_REFS) out.push(id); };
  add(slide.backgroundContentId);
  add(slide.backgroundVideoContentId);
  for (const e of slide.elements || []) if (MEDIA_KINDS.has(e.kind)) add(e.contentId);
  return out;
}

/**
 * [{ content_id, filepath, content_rev, mime_type, remote_url? }] for a slide widget's config.
 * `workspaceId` null means a platform template: platform content only (imageResolverFor's rule).
 */
function slideMediaFor(db, rawConfig, workspaceId) {
  let cfg = rawConfig;
  if (typeof cfg === 'string') { try { cfg = JSON.parse(cfg || '{}'); } catch (_) { return []; } }
  // #940: a photo bound to a data source field is the library item downloaded for it, cached like
  // any other (lib/data-sources/images.js). A slide without a binding is untouched.
  if (workspaceId) { try { cfg = require('./data-sources/images').applyToSlideConfig(cfg, workspaceId, db); } catch (_) { /* as authored */ } }
  const ids = slideContentIds(cfg);
  if (!ids.length) return [];
  const sql = `SELECT id, filepath, remote_url, mime_type, COALESCE(NULLIF(updated_at, 0), created_at) AS rev
                 FROM content WHERE id IN (${ids.map(() => '?').join(',')}) AND `
    + (workspaceId ? 'workspace_id = ?' : 'workspace_id IS NULL');
  let rows;
  try { rows = db.prepare(sql).all(...ids, ...(workspaceId ? [workspaceId] : [])); } catch (_) { return []; }
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out = [];
  for (const id of ids) {
    const r = byId.get(id);
    if (!r) continue;
    const m = { content_id: r.id, filepath: r.filepath || null, content_rev: r.rev || 0, mime_type: r.mime_type || null };
    if (r.remote_url) m.remote_url = r.remote_url;   // the player fetches these itself; nothing to cache
    /*
     * A video's first-frame still (lib/video-poster.js), named in the page as
     * /uploads/content/<poster.filepath>. A player that knows the field fetches it from
     * /api/content/<id>/poster?rev=<poster.rev>, scales it to its own screen and answers that URL
     * from its cache, exactly like the clip itself. Only when the still is ready; a player that
     * does not know the field ignores it and the page loads the still from the server.
     */
    else if (/^video\//i.test(String(r.mime_type || ''))) {
      let p = null;
      try { p = require('./video-poster').posterFor(r.id, workspaceId || null); } catch (_) { p = null; }
      if (p) m.poster = { filepath: p.filepath, rev: p.rev };
    }
    out.push(m);
  }
  return out;
}

/**
 * What a slide's media adds to its widget_rev: the newest content_rev among them. A replace stamps
 * the content's updated_at, so it only ever grows, and the page's URL (rev=…) changes exactly when
 * one of its files was replaced. 0 for a slide without media, so its rev is unchanged.
 */
function mediaRevSalt(media) {
  let newest = 0;
  for (const m of media || []) {
    const r = Number(m && m.content_rev);
    if (Number.isFinite(r) && r > newest) newest = r;
    // A still that became ready after the page was cached changes the page too (it gains poster=).
    const pr = Number(m && m.poster && m.poster.rev);
    if (Number.isFinite(pr) && pr > newest) newest = pr;
  }
  return newest;
}

module.exports = { slideContentIds, slideMediaFor, mediaRevSalt, MEDIA_KINDS, MAX_REFS };
