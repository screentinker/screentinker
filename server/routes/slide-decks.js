const express = require('express');
const router = express.Router();
// Abuse backstop (lib/backstop-limiter.js): already counted app-wide; here so this router is never unguarded.
router.use(require('../lib/backstop-limiter'));
const { v4: uuidv4 } = require('uuid');
const { db } = require('../db/database');
const { resourceAccess } = require('../lib/tenancy');
const deckLib = require('../lib/slide-deck');
const slideRender = require('../lib/slide-render');
const slideLimits = require('../lib/slide-limits');
const slidePreview = require('../lib/slide-preview');
const rscope = require('../lib/resource-scope');

/*
 * Slide decks — the authoring surface for PowerPoint-style slides.
 *
 * ⚠️ EVERYTHING HERE IS AN EDITOR CONCERN. A deck publishes to a playlist of slide widgets, and
 * from that moment the deck row has no part in playback: players, scheduling, groups and the
 * resolver see only the widgets and the playlist. That is deliberate — it is what keeps a new
 * authoring model from becoming a new duty at every reader in the codebase.
 *
 * ⚠️ WHICH MEANS DELETING A DECK MUST NOT BLANK A SCREEN. See DELETE below: the published playlist
 * and its widgets are what somebody's wall is showing, and they outlive the document that made them
 * unless the caller explicitly asks otherwise.
 */

const nowSec = () => Math.floor(Date.now() / 1000);

/**
 * Scope every read and write to the caller's workspace, the way content and devices do.
 *
 * ⚠️ A DECK OF A WORKSPACE THE CALLER CANNOT REACH IS "NOT FOUND", THE SAME ANSWER AS AN UNKNOWN
 *    ID; a 403 there told the caller the id exists in some other tenant (#1034 for widgets). 403
 *    stays where the caller can see the deck and their role cannot change it.
 */
function checkDeckAccess(req, res, requireWrite) {
  const deck = db.prepare('SELECT * FROM slide_decks WHERE id = ?').get(req.params.id);
  const ws = deck && deck.workspace_id ? db.prepare('SELECT * FROM workspaces WHERE id = ?').get(deck.workspace_id) : null;
  const ctx = ws && resourceAccess(req, ws);
  if (!ctx) { res.status(404).json({ error: 'Deck not found' }); return null; }
  // #1192: a limited person reaches the granted decks only; any other answers like an unknown id.
  const scope = rscope.scopeFor(db, req, deck.workspace_id);
  if (scope && !scope.decks.has(deck.id)) { res.status(404).json({ error: 'Deck not found' }); return null; }
  // A read-only member may VIEW a deck but not author, publish, or delete it — the same rule
  // playlists (loadPlaylistAccess) and schedules already enforce, and which was missing here. Publish
  // builds slide widgets + a playlist and fans a playlist-update to every screen, so this gate is what
  // keeps a workspace_viewer off live signage.
  if (requireWrite && !ctx.actingAs && ctx.workspaceRole === 'workspace_viewer') {
    res.status(403).json({ error: 'Read-only access' }); return null;
  }
  // CORPORATE: a deck whose playlist head office plays (inside a corporate playlist) is authored by
  // head office's corporate authors only — save, publish and delete alike.
  if (requireWrite) {
    const corpGuard = require('../lib/corporate/guard');
    try { corpGuard.assertMediaWritable(req, 'slide_deck', deck.id); } catch (e) {
      if (corpGuard.send(res, e, req)) return null;
      throw e;
    }
  }
  return deck;
}

function parseDoc(deck) {
  try { return JSON.parse(deck.doc || '{"slides":[]}'); } catch (e) { return { slides: [] }; }
}

/** A deck as the editor wants it: the document, plus what publishing it would warn about. */
function present(deck) {
  const doc = deckLib.normalizeDeck(parseDoc(deck));
  return {
    id: deck.id,
    name: deck.name,
    playlist_id: deck.playlist_id,
    created_at: deck.created_at,
    updated_at: deck.updated_at,
    revision: deck.revision || 0,
    doc,
    warnings: deckLib.deckWarnings(doc, voDurations(doc, deck.workspace_id)),
    // #1277: how much one slide may hold on this server (SLIDE_MAX_ELEMENTS). The editor reads its
    // cap from here rather than keeping a copy, so the two can never disagree.
    limits: slideLimits.forEditor(),
  };
}

/*
 * #1277: a slide over this server's limit is REFUSED, never cut down. The renderer and the stored
 * document are normalized to the much larger ceiling (lib/slide-limits.js), so without this an
 * over-limit slide would be stored whole; with the old fixed bound it was silently truncated, and
 * elements, words and pictures vanished on save. Checked on the raw document, before normalizing.
 */
function refuseOversized(res, rawDoc) {
  const problem = slideLimits.checkDeck(rawDoc);
  if (!problem) return false;
  res.status(422).json(slideLimits.errorBody(problem));
  return true;
}

/*
 * #1192: what a limited person adds to a slide must be theirs (lib/resource-scope.js deckDocRefusal), to
 * save it and to preview it. The document as sent AND as it will be stored are both looked at.
 */
function refuseOutsideScope(req, res, deck, sent, clean) {
  const scope = rscope.scopeFor(db, req, deck.workspace_id);
  if (!scope) return false;
  // The deck's own published slides count as already there: undo can bring a removed slide back.
  let own = [];
  try { own = JSON.parse(deck.published_widget_ids || '[]'); } catch (_) { own = []; }
  const why = rscope.deckDocRefusal(db, scope, [parseDoc(deck), own], [sent, clean]);
  if (why === 'content') res.status(404).json({ error: 'Content not found' });
  else if (why) res.status(403).json(rscope.refusedBody());
  return !!why;
}

/*
 * Lengths for the voiceovers a deck references, so deckWarnings can say when one outruns its slide.
 *
 * Looked up HERE rather than inside deckWarnings, which has no database on purpose — the same split
 * as normalizeSlide's injected image resolver. One query for the whole deck, not one per slide.
 *
 * `duration_sec` is null for anything never probed (an image, an upload ffprobe could not read), and
 * those ids are simply absent from the map — the lint stays quiet rather than guessing.
 */
function voDurations(doc, workspaceId) {
  const ids = [...new Set((doc.slides || [])
    .map((s) => s.template && s.template.audio && s.template.audio.vo)
    .filter((id) => typeof id === 'string' && id))];
  if (!ids.length || !workspaceId) return {};
  // Scope to the deck's workspace: a vo id sits in a doc the editor authored, so a foreign content
  // UUID could otherwise probe another workspace's content existence and coarse duration via the
  // deck warnings.
  const rows = db.prepare(
    `SELECT id, duration_sec FROM content WHERE duration_sec IS NOT NULL AND workspace_id = ? AND id IN (${ids.map(() => '?').join(',')})`
  ).all(workspaceId, ...ids);
  return Object.fromEntries(rows.map((r) => [r.id, r.duration_sec]));
}

/*
 * The editor's QR preview.
 *
 * ⚠️ IT EXISTS SO THE CANVAS IS NOT A LIAR. The deck editor draws its own WYSIWYG stage rather than
 * framing a server render, so without this a QR would preview as a grey rectangle and only become a
 * real code once it reached a screen — the operator could not tell a working code from a broken one
 * until the poster was on a wall. The designer this feature replaces did exactly that: its QR was a
 * box with the word "QR" in it, and generateInnerHTML has no `qr` case at all, so the element
 * vanished entirely from the published widget.
 *
 * ⚠️ AND IT CALLS THE RENDERER'S OWN DRAWING CODE. A second QR implementation in the browser would
 * be a second thing to keep in step, and the failure — a preview that scans and a slide that does
 * not, or the reverse — is invisible on the machine that authored it.
 *
 * ⚠️ RETURNED AS JSON, NOT AS image/svg+xml. Serving an SVG document from the dashboard's own
 * origin is a category of thing worth not starting: an SVG loaded as a document can carry script,
 * and the fact that THIS one is generated and carries no operator text is a property of today's
 * code rather than of the content type. The editor base64s it into a data: URL for an <img>, which
 * cannot execute anything whatever the bytes turn out to be.
 */
/*
 * The fonts a slide can use, for the editor of a person limited to some decks (#1192): the widget and
 * font libraries it normally asks are refused for them, and without the list every slide would be
 * edited in the wrong typeface. Names and files only, which every screen fetches anyway.
 */
router.get('/fonts', (req, res) => {
  res.json({ fonts: require('../lib/slide-fonts').catalogue(), custom: require('./fonts').fontsForWorkspace(req.workspaceId) });
});

router.get('/qr-preview', (req, res) => {
  const text = String(req.query.text || '').slice(0, slideRender.MAX_FIELD_CHARS);
  const svg = slideRender.qrSvg(
    text,
    Object.prototype.hasOwnProperty.call(slideRender.QR_EC, req.query.ec) ? req.query.ec : 'M',
    String(req.query.fg || ''),
    String(req.query.bg || ''),
  );
  if (!svg) return res.status(422).json({ error: 'Payload is empty or too long to encode' });
  res.json({ svg });
});

router.get('/', (req, res) => {
  if (!req.workspaceId) return res.json([]);
  const scope = rscope.scopeFor(db, req, req.workspaceId);
  const rows = db.prepare(
    'SELECT * FROM slide_decks WHERE workspace_id = ? ORDER BY updated_at DESC').all(req.workspaceId)
    .filter((d) => !scope || scope.decks.has(d.id));
  // The list view wants a count and a name, not every element of every slide.
  res.json(rows.map((d) => {
    const doc = deckLib.normalizeDeck(parseDoc(d));
    return {
      id: d.id, name: d.name, playlist_id: d.playlist_id, created_at: d.created_at, updated_at: d.updated_at,
      slide_count: doc.slides.length,
      total_sec: doc.slides.reduce((a, s) => a + s.dwell_sec, 0),
    };
  }));
});

router.post('/', (req, res) => {
  if (!req.workspaceId) {
    return res.status(403).json({ error: 'No workspace context. Switch to a workspace before creating a deck.' });
  }
  // Read-only members cannot create decks (mirrors playlists' create gate). The write routes below
  // are gated in checkDeckAccess; this is the create path that has no deck to load yet.
  if (!req.actingAs && req.workspaceRole === 'workspace_viewer') {
    return res.status(403).json({ error: 'Read-only access' });
  }
  // #1192: a new deck would be in nobody's scope, its maker's included.
  if (rscope.isScoped(db, req, req.workspaceId)) return res.status(403).json(rscope.refusedBody());
  const name = String((req.body && req.body.name) || '').trim().slice(0, 120);
  if (!name) return res.status(400).json({ error: 'A deck needs a name.' });

  if (refuseOversized(res, req.body && req.body.doc)) return;
  const id = uuidv4();
  const doc = deckLib.normalizeDeck(req.body && req.body.doc);
  const ts = nowSec();
  db.prepare(`INSERT INTO slide_decks (id, workspace_id, user_id, name, doc, created_at, updated_at)
              VALUES (?,?,?,?,?,?,?)`)
    .run(id, req.workspaceId, req.user.id, name, JSON.stringify(doc), ts, ts);
  res.status(201).json(present(db.prepare('SELECT * FROM slide_decks WHERE id = ?').get(id)));
});

router.get('/:id', (req, res) => {
  const deck = checkDeckAccess(req, res);
  if (!deck) return;
  res.json(present(deck));
});

/*
 * #1093: copy a deck, so one built for a landscape screen can be reworked for a portrait one
 * without rebuilding it. The copy lands in the SOURCE deck's workspace, unpublished.
 *
 * ⚠️ EVERY slide.widget_id IS CLEARED. Publish reuses the widget a slide names when that widget is
 * in the same workspace (lib/slide-deck.js), so a copy that kept them would, on its first publish,
 * write its slides over the ORIGINAL deck's widgets: the original's screens would start showing
 * the copy. Cleared, each slide gets its own widget on the copy's first publish. playlist_id and
 * published_widget_ids are left at their defaults for the same reason: the copy has published
 * nothing.
 *
 * Reading is enough to see a deck, but making a new one is a write: a read-only member is refused,
 * as POST / refuses them. A corporate (head-office) deck may be copied; the copy is an ordinary
 * deck of this workspace and the original stays locked.
 */
router.post('/:id/duplicate', (req, res) => {
  const deck = checkDeckAccess(req, res);
  if (!deck) return;
  // The caller's role in the DECK's workspace (as checkDeckAccess judges it), not in whichever
  // workspace their session happens to be switched to.
  const ctx = resourceAccess(req, db.prepare('SELECT * FROM workspaces WHERE id = ?').get(deck.workspace_id));
  if (!ctx || (!ctx.actingAs && ctx.workspaceRole === 'workspace_viewer')) {
    return res.status(403).json({ error: 'Read-only access' });
  }
  if (rscope.isScoped(db, req, deck.workspace_id)) return res.status(403).json(rscope.refusedBody());
  const asked = String((req.body && req.body.name) || '').trim();
  const name = (asked || `${deck.name} (copy)`).slice(0, 120);
  const doc = deckLib.normalizeDeck(parseDoc(deck));
  for (const s of doc.slides) s.widget_id = null;

  const id = uuidv4();
  const ts = nowSec();
  db.prepare(`INSERT INTO slide_decks (id, workspace_id, user_id, name, doc, created_at, updated_at)
              VALUES (?,?,?,?,?,?,?)`)
    .run(id, deck.workspace_id, req.user.id, name, JSON.stringify(doc), ts, ts);
  res.status(201).json(present(db.prepare('SELECT * FROM slide_decks WHERE id = ?').get(id)));
});

/*
 * Save the document. ⚠️ SAVING IS NOT PUBLISHING, and the split is the point: an operator part-way
 * through a deck has every right to a slide that does not add up yet, and nothing should reach a
 * screen until they say so. Warnings come back on every save so the editor can show the problem
 * while they work rather than refusing the keystroke.
 */
router.put('/:id', (req, res) => {
  const deck = checkDeckAccess(req, res, true);
  if (!deck) return;

  /*
   * QA pass 5 fresh-5: the editor sends the revision it loaded (base_revision). A save over a newer
   * version (somebody else saved, or published, since) is refused with 409 and the current revision,
   * so the editor can offer to reload or to overwrite (by saving again with that revision). Without
   * base_revision the save goes through as before, for API callers that never sent one.
   */
  const base = req.body ? req.body.base_revision : undefined;
  if (base !== undefined && base !== null) {
    if (!Number.isInteger(base) || base < 0) return res.status(400).json({ error: 'base_revision must be a whole number', field: 'base_revision' });
    if (base !== (deck.revision || 0)) {
      return res.status(409).json({
        error: 'This deck was changed by someone else since you opened it.',
        code: 'DECK_CHANGED', revision: deck.revision || 0, updated_at: deck.updated_at,
      });
    }
  }

  const name = req.body && req.body.name !== undefined
    ? String(req.body.name).trim().slice(0, 120) : deck.name;
  if (!name) return res.status(400).json({ error: 'A deck needs a name.' });

  /*
   * #1277: a deck already over the limit (saved under a higher SLIDE_MAX_ELEMENTS) is refused here
   * too, with the slide named, rather than saved cut down: it keeps playing and opening as it is.
   * A rename alone (no doc) does not touch the slides and is not checked.
   */
  if (req.body && req.body.doc !== undefined && refuseOversized(res, req.body.doc)) return;
  const doc = req.body && req.body.doc !== undefined
    ? deckLib.normalizeDeck(req.body.doc) : deckLib.normalizeDeck(parseDoc(deck));
  if (req.body && req.body.doc !== undefined && refuseOutsideScope(req, res, deck, req.body.doc, doc)) return;

  const docJson = JSON.stringify(doc);
  // The revision check and the write are one statement: two saves that both passed the check above
  // cannot both land (the second matches no row and is refused the same way).
  const wrote = db.prepare('UPDATE slide_decks SET name = ?, doc = ?, updated_at = ?, revision = revision + 1 WHERE id = ? AND revision = ?')
    .run(name, docJson, nowSec(), deck.id, deck.revision || 0);
  if (!wrote.changes) {
    const now = db.prepare('SELECT revision, updated_at FROM slide_decks WHERE id = ?').get(deck.id) || {};
    return res.status(409).json({ error: 'This deck was changed by someone else since you opened it.', code: 'DECK_CHANGED', revision: now.revision || 0, updated_at: now.updated_at });
  }
  // #940: a photo bound to a data source field is downloaded now, in the background, so the editor
  // preview and the published slide have it before the source's next sync.
  if (docJson.includes('_ds":"{{ds:')) require('../lib/data-sources/images').requestFor(deck.workspace_id);
  require('../lib/revisions').recordCurrent(db, 'slide_deck', deck.id, { actor: require('../lib/releases').actorOf(req), summary: 'Saved' });
  /*
   * A renamed deck takes its playlist's name along — but ONLY while the playlist still has the
   * deck's old name (the one Publish gave it). A playlist somebody renamed on the Playlists page
   * keeps the name they chose. Same write as a rename there (routes/playlists.js PUT): a name is
   * not playback, so nothing is marked draft and no screen restarts.
   */
  if (name !== deck.name && deck.playlist_id) {
    const pl = db.prepare('SELECT id, name, workspace_id FROM playlists WHERE id = ?').get(deck.playlist_id);
    // #714: an admin-locked playlist keeps its name unless an admin renames the deck.
    if (pl && pl.workspace_id === deck.workspace_id && pl.name === deck.name && !require('./playlists').adminLockedFor(req, pl.id)) {
      db.prepare("UPDATE playlists SET name = ?, updated_at = strftime('%s','now') WHERE id = ?").run(name, pl.id);
      require('../lib/revisions').recordCurrent(db, 'playlist', pl.id, { actor: require('../lib/releases').actorOf(req), summary: 'Renamed' });
    }
  }
  res.json(present(db.prepare('SELECT * FROM slide_decks WHERE id = ?').get(deck.id)));
});

/*
 * Publish: one slide widget per page, plus a playlist that orders them.
 *
 * ⚠️ THE RETURNED DOCUMENT IS PERSISTED HERE, not left to the client. Publishing assigns a widget id
 * to every slide that did not have one, and those ids are how the NEXT publish recognises a slide it
 * has already built. Dropping them on the floor would make every republish create a fresh set of
 * widgets and leave the old ones orphaned in the library.
 */
/*
 * The deck's release, called by lib/releases.js AFTER the release policy has passed. The deck's
 * own playlist is an internal artefact of the deck (one widget per slide), so the deck is the
 * unit that is reviewed and this publishes its playlist directly.
 *
 * ⚠️ published_widget_ids IS PERSISTED HERE OR NOT AT ALL. It is the server's own record of what
 * a publish created, and the next publish diffs against it to work out what to remove. Losing it
 * means a removed slide's widget is never cleaned up; it is also why the drop set is not read
 * out of the caller's document, where naming a foreign widget id would delete somebody else's.
 *
 * ⚠️ Published through the playlist's OWN publish path, not by writing published_snapshot: that
 * function carries the change-triggered guard which keeps an unchanged resolved list from
 * restarting every screen showing this playlist.
 */
function publishDeckNow(deck, req) {
  let priorIds = [];
  try { priorIds = JSON.parse(deck.published_widget_ids || '[]'); } catch (e) { priorIds = []; }
  const out = deckLib.publishDeck(db, {
    deck, doc: parseDoc(deck), userId: req.user.id, playlistId: deck.playlist_id,
    publishedWidgetIds: priorIds,
    publishedVariants: deck.published_variants,
  });
  // Publish writes the document too (each slide's widget id), so it moves the revision on.
  db.prepare('UPDATE slide_decks SET doc = ?, playlist_id = ?, published_widget_ids = ?, published_variants = ?, published_aspect = ?, updated_at = ?, revision = revision + 1 WHERE id = ?')
    .run(JSON.stringify(out.doc), out.playlistId, JSON.stringify(out.publishedWidgetIds), JSON.stringify(out.publishedVariants || {}), out.publishedAspect || '16:9', nowSec(), deck.id);
  // `release`: reached only through releaseSlideDeck, past the gate.
  require('./playlists').publishPlaylist(out.playlistId, req, undefined, { release: true });
  /*
   * A slide edited here may also play outside this deck's playlist: added by hand to another
   * playlist, or a banner in a layout zone. The deck's republish pushes only its own screens, so
   * the others would keep the old page (and the old "Transparent background" flag, which is worked
   * out live from the widget's config, ws/deviceSocket.js) until their next refresh. Same push as
   * a widget edit (routes/widgets.js PUT). A screen already pushed gets an identical payload, which
   * players treat as unchanged.
   */
  if (out.changedWidgetIds && out.changedWidgetIds.length) {
    try {
      const io = req && req.app && req.app.get('io');
      if (io) {
        const { buildPlaylistPayload } = require('../ws/deviceSocket');
        const commandQueue = require('../lib/command-queue');
        const { devicesPlayingWidget } = require('../lib/devices-playing');
        const ids = new Set();
        for (const w of out.changedWidgetIds) for (const d of devicesPlayingWidget(w)) ids.add(d);
        for (const d of ids) commandQueue.queueOrEmitPlaylistUpdate(io.of('/device'), d, buildPlaylistPayload);
      }
    } catch (_) { /* best effort; the heartbeat refresh picks it up */ }
  }
  return out;
}

/*
 * #1344: play the deck as it is in the editor, without saving or publishing it (lib/slide-preview.js). Reading is enough: nothing
 * is written. The player loads the payload with the session that asked for it; the id alone is not enough.
 */
router.post('/:id/preview-session', (req, res) => {
  const deck = checkDeckAccess(req, res);
  if (!deck) return;
  const b = req.body || {}, doc = b.doc === undefined ? parseDoc(deck) : b.doc;
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return res.status(400).json({ error: 'doc must be a deck document', field: 'doc' });
  if (refuseOversized(res, doc)) return;
  if (refuseOutsideScope(req, res, deck, doc, deckLib.normalizeDeck(doc))) return;
  try {
    const out = slidePreview.create({ deck, doc, userId: req.user.id, aspect: typeof b.aspect === 'string' ? b.aspect : null });
    res.status(201).json({ id: out.id, slides: out.slides, player_url: `/player?preview=1&deck_preview=${out.id}` });
  } catch (e) {
    console.error('[slide-deck] preview failed:', e && e.message);
    res.status(500).json({ error: 'Could not preview this deck.' });
  }
});

router.get('/preview-session/:sid/preview-payload', (req, res) => {
  const s = slidePreview.get(String(req.params.sid));
  if (!s || s.userId !== req.user.id) return res.status(410).json({ error: 'This preview has expired. Open it again.' });
  req.params.id = s.deckId;
  if (!checkDeckAccess(req, res)) return;
  res.set('Cache-Control', 'no-store');
  res.json(s.payload);
});

router.post('/:id/publish', (req, res) => {
  const deck = checkDeckAccess(req, res, true);
  if (!deck) return;

  // 3.0 accessibility: the opt-in "do not publish with accessibility errors" policy (lib/a11y).
  const gate = require('../lib/a11y').publishGate(db, deck.workspace_id, 'slide_deck', deck.id);
  if (gate) return res.status(gate.status).json({ error: gate.error, code: gate.code, errors: gate.check.errors });

  // #1277: a deck saved under a higher SLIDE_MAX_ELEMENTS does not reach more screens once the
  // limit is lowered. What is already published keeps playing.
  if (refuseOversized(res, parseDoc(deck))) return;

  let out;
  try {
    out = require('../lib/releases').releaseSlideDeck(db, deck.id, req, { actor: require('../lib/releases').actorOf(req) });
  } catch (e) {
    if (e && e.name === 'ReleaseError') return res.status(e.status || 409).json({ error: e.message, code: e.code });
    if (require('../lib/corporate/guard').send(res, e, req)) return;
    console.error('[slide-deck] publish failed:', e && e.message);
    return res.status(500).json({ error: 'Could not publish this deck.' });
  }

  res.json({
    ...present(db.prepare('SELECT * FROM slide_decks WHERE id = ?').get(deck.id)),
    published: { playlist_id: out.playlistId, slides: out.slideCount, removed: out.removed },
  });
});

/*
 * ⚠️ DELETING THE DOCUMENT DOES NOT TAKE THE SCREENS DOWN WITH IT.
 *
 * By the time a deck has been published, what is on the wall is a playlist of widgets — possibly
 * assigned to devices, possibly on a schedule, possibly inside another playlist. A delete that
 * cascaded into those would turn "remove this draft from my list" into an outage, and the operator
 * would have had no way to know that was the offer.
 *
 * `?with_published=1` is the explicit second act, and it still refuses to remove a widget that
 * something else plays.
 *
 * ⚠️ THE WIDGETS IT REMOVES COME FROM published_widget_ids, NEVER FROM THE DOCUMENT. slide.widget_id
 * sits in a blob the caller writes with PUT, so reading the delete set out of it let a member put
 * another tenant's slide widget id on a slide and delete that widget here (any orphaned slide
 * widget, in any org). published_widget_ids is written only by publish (and by a sign's create),
 * the same server-side record publish diffs against (lib/slide-deck.js). Each delete is ALSO
 * pinned to the deck's workspace, so even a bad record cannot reach outside it, and an id that is
 * not this deck's counts for nothing: the answer is the same as for an id that does not exist.
 */
router.delete('/:id', (req, res) => {
  const deck = checkDeckAccess(req, res, true);
  if (!deck) return;

  if (rscope.isScoped(db, req, deck.workspace_id)) return res.status(403).json(rscope.refusedBody());

  const alsoPublished = req.query.with_published === '1' || req.query.with_published === 'true';
  let removedWidgets = 0;
  let ownIds = [];
  try { ownIds = JSON.parse(deck.published_widget_ids || '[]'); } catch (e) { ownIds = []; }
  if (!Array.isArray(ownIds)) ownIds = [];
  ownIds = [...new Set(ownIds.filter((v) => typeof v === 'string' && v))];
  const variantIds = deckLib.variantIds(deck.published_variants);
  // #714: removing the published slides (or the shape variants screens are swapped to) changes what
  // an admin-locked playlist plays, so only an admin of its workspace may do it.
  if ((alsoPublished || variantIds.length) && require('./playlists').adminLockRefused(req, res, deck.playlist_id)) return;

  const tx = db.transaction(() => {
    if (alsoPublished && deck.playlist_id) {
      for (const widgetId of ownIds) {
        // Only this deck's own playlist, and only while it is in the deck's workspace.
        db.prepare(`DELETE FROM playlist_items WHERE playlist_id = ? AND widget_id = ?
                      AND playlist_id IN (SELECT id FROM playlists WHERE workspace_id = ?)`)
          .run(deck.playlist_id, widgetId, deck.workspace_id);
        const stillUsed = db.prepare('SELECT COUNT(*) AS n FROM playlist_items WHERE widget_id = ?')
          .get(widgetId).n;
        if (!stillUsed) {
          const r = db.prepare("DELETE FROM widgets WHERE id = ? AND widget_type = 'slide' AND workspace_id = ?")
            .run(widgetId, deck.workspace_id);
          removedWidgets += r.changes;
        }
      }
    }
    /*
     * #1093: the deck's shape variants go on EVERY delete, with or without with_published. The
     * record of them (published_variants) goes with the deck row, so a variant left behind here
     * would be orphaned for good. dropVariantWidget keeps one that something plays by hand.
     */
    for (const vId of variantIds) {
      removedWidgets += deckLib.dropVariantWidget(db, vId, deck.workspace_id);
    }
    db.prepare('DELETE FROM slide_decks WHERE id = ?').run(deck.id);
  });
  tx();

  /*
   * #1093: screens that played an extra shape were swapped to a variant at payload time. With the
   * deck gone they play the main layout; push them now (same best-effort push as publishDeckNow)
   * rather than leave them on a removed widget until their next refresh.
   */
  if (variantIds.length) {
    try {
      const io = req && req.app && req.app.get('io');
      if (io) {
        const { buildPlaylistPayload } = require('../ws/deviceSocket');
        const commandQueue = require('../lib/command-queue');
        const { devicesPlayingWidget } = require('../lib/devices-playing');
        const ids = new Set();
        for (const w of ownIds) for (const d of devicesPlayingWidget(w)) ids.add(d);
        for (const d of ids) commandQueue.queueOrEmitPlaylistUpdate(io.of('/device'), d, buildPlaylistPayload);
      }
    } catch (_) { /* best effort; the heartbeat refresh picks it up */ }
  }

  require('../lib/library-folders').forget(db, 'slide_deck', deck.id);   // where it was filed
  res.json({
    success: true,
    removed_widgets: removedWidgets,
    // Said plainly rather than implied: the playlist is still there and may still be on a screen.
    playlist_kept: !!deck.playlist_id,
  });
});

module.exports = router;
module.exports.publishDeckNow = publishDeckNow;
