const express = require('express');
const router = express.Router();
// Abuse backstop (lib/backstop-limiter.js): already counted app-wide; here so this router is never unguarded.
router.use(require('../lib/backstop-limiter'));
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { db } = require('../db/database');
const { devicesPlayingWidget } = require('../lib/devices-playing');
const slideRender = require('../lib/slide-render');
const appConfig = require('../config');
const { PLATFORM_ROLES, ELEVATED_ROLES } = require('../middleware/auth');
const { denyReadOnly, resourceAccess } = require('../lib/tenancy');
const { isRealTimezone } = require('../lib/device-timezone');
const { escapeHtml, safeUrl, safeCss, safeNumber } = require('../lib/widget-sanitize');
const { Parser: HtmlParser } = require('htmlparser2');
const backgrounds = require('../lib/backgrounds');
const pluginRegistry = require('../lib/plugins/registry');
const { BUILTIN_WIDGET_TYPES } = require('../lib/plugins/reserved');
const { redactSecrets, mergeSecrets, fieldsForWidget, redactConfigJson } = require('../lib/plugins/secrets');
const { configFromBody } = require('../lib/widget-config-input');
const { asText } = require('../lib/api-errors');

function redactWidgetRow(row) {
  if (!row) return row;
  const fields = fieldsForWidget(row.widget_type);
  const out = { ...row };
  out.config = redactConfigJson(row.config, fields);
  if (row.draft_config) {
    let draft;
    try { draft = JSON.parse(row.draft_config); } catch { draft = null; }
    if (draft && draft.config && typeof draft.config === 'object' && !Array.isArray(draft.config)) {
      const redacted = redactSecrets(draft.config, fields);
      if (JSON.stringify(redacted) !== JSON.stringify(draft.config)) {
        out.draft_config = JSON.stringify({ ...draft, config: redacted });
      }
    }
  }
  return out;
}

function storedWidgetConfig(widget) {
  if (widget && widget.draft_config) {
    try {
      const draft = JSON.parse(widget.draft_config);
      if (draft && draft.config && typeof draft.config === 'object') return draft.config;
    } catch { /* fall through to live config */ }
  }
  try { return JSON.parse((widget && widget.config) || '{}'); } catch { return {}; }
}

// For preview only: inline /api/content/:id/file and /thumbnail URLs as data URIs,
// scoped to the caller's current workspace. Lets the srcdoc preview iframe show
// logos/bg images before the widget is saved (post-save they're reachable via
// the widget-reference gate).
const MAX_INLINE_BYTES = 10 * 1024 * 1024; // 10MB cap — base64 expands ~1.33x
const MIME_RE = /^image\/[a-zA-Z0-9.+-]+$/;
function inlineUserContent(html, workspaceId) {
  if (!workspaceId) return html;
  return html.replace(/\/api\/content\/([a-f0-9-]+)\/(file|thumbnail)/gi, (match, id, kind) => {
    const c = db.prepare('SELECT filepath, thumbnail_path, mime_type, workspace_id FROM content WHERE id = ?').get(id);
    // Inline content only when it lives in the caller's workspace, or is a
    // platform-template row (workspace_id IS NULL) shared with everyone.
    if (!c) return match;
    if (c.workspace_id && c.workspace_id !== workspaceId) return match;
    const filename = kind === 'thumbnail' ? c.thumbnail_path : c.filepath;
    if (!filename) return match;
    // YouTube (and other remote-sourced) content stores thumbnail_path as a remote
    // http(s) URL, not a local file. Don't try to read it from disk (would ENOENT the
    // same way the serving route did) — leave the /api/content/:id/thumbnail reference
    // in place; the thumbnail route proxies it same-origin and CSP img-src allows https:.
    if (/^https?:\/\//i.test(filename)) return match;
    const mime = kind === 'thumbnail' ? 'image/jpeg' : c.mime_type;
    if (!mime || !MIME_RE.test(mime)) return match;
    const safe = path.resolve(appConfig.contentDir, path.basename(filename));
    if (!safe.startsWith(path.resolve(appConfig.contentDir))) return match;
    try {
      const st = fs.statSync(safe);
      if (!st.isFile() || st.size > MAX_INLINE_BYTES) return match;
      const buf = fs.readFileSync(safe);
      return `data:${mime};base64,${buf.toString('base64')}`;
    } catch { return match; }
  });
}

/*
 * Is this an actual IANA zone? (#316)
 *
 * ⚠️ CHARACTER-SHAPE IS NOT VALIDATION. This used to test the string against a character class,
 * which passes anything spelled like a zone and rejects anything spelled unusually, neither of
 * which is the question. A Spanish operator hit both halves of that in one sitting:
 *
 *   "España"  -> the 'ñ' fails a character class -> silently fell back to UTC -> clock two hours
 *                behind, with nothing anywhere saying why.
 *   "Spain"   -> passes a character class, is not a zone -> toLocaleTimeString throws RangeError
 *   "GMT+2"   -> inside the generated widget script -> the clock renders NOTHING at all.
 *
 * Intl is the only thing that actually knows, so ask it. Kept as a fallback for configs already
 * stored with a bad value (a blank clock is worse than a wrong one); new values are rejected at
 * save time by validateTimezone below, so nobody silently gets UTC again.
 */
function safeTimezone(tz) {
  if (!tz || !isRealTimezone(tz)) return 'UTC';
  // Intl's own spelling of the zone, not the caller's string: isRealTimezone already refuses quotes
  // and backslashes, and this makes what is inlined into the clock's script text Intl produced.
  return new Intl.DateTimeFormat('en-US', { timeZone: tz }).resolvedOptions().timeZone;
}

function serverTimezone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; }
  catch (_) { return 'UTC'; }
}

function clockDateFormat(format) {
  switch (format) {
    case 'long': return "year:'numeric', month:'long', day:'numeric'";
    case 'medium': return "year:'numeric', month:'short', day:'numeric'";
    case 'short': return "year:'2-digit', month:'2-digit', day:'2-digit'";
    default: return "weekday:'long', year:'numeric', month:'long', day:'numeric'";
  }
}

// A size of zero or less is no size: the browser ignores it and draws the time smaller than the date.
const clockSize = (v) => { const n = safeNumber(v, 64); return n > 0 ? n : 64; };

function clockDatePosition(position) {
  return ['above', 'below', 'left', 'right'].includes(position) ? position : 'below';
}

/*
 * A BCP-47 tag, structurally — same approach and same expression as slide-render.js's LOCALE_RE.
 *
 * ⚠️ EMPTY MEANS "THE PLAYER'S OWN LOCALE", NOT ENGLISH (#323). The clock and date were formatted
 * with a hardcoded 'en-US', so a Spanish operator got "Wednesday, September 3" on a screen whose
 * dashboard, timezone and audience were all Spanish, with no setting anywhere to change it. An
 * empty locale now yields `__stLocale`, the screen's own language, worked out in the widget itself.
 *
 * qa-tv-2: that used to be the literal `undefined`, i.e. the JS engine's ICU default. On LG webOS 4
 * (Chrome 53) that default is 'ko' even when the TV's UI language, navigator.language, is en-US, so
 * the clock came out in Korean. CLOCK_LOCALE_JS picks navigator.language (then languages[0]) when
 * the engine can format it, and 'en' otherwise; never the engine default.
 */
const LOCALE_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/;
// fixHourCycle (lib/hour-cycle.js): a 12-hour clock never shows 00:38 pm.
const { FIX_HOUR_CYCLE_JS } = require('../lib/hour-cycle');

function safeLocale(l) {
  if (!l || typeof l !== 'string') return '__stLocale';     // the screen's language (CLOCK_LOCALE_JS)
  return LOCALE_RE.test(l) ? `'${l}'` : '__stLocale';
}
// ES5: it runs on every engine the clock does, Chrome 53 and SSSP included (lib/screen-locale.js).
const { CLOCK_LOCALE_JS, SCREEN_LOCALE_JS } = require('../lib/screen-locale');

/*
 * Save-time gate. Returns an error string, or null when the value is fine. A widget config is
 * accepted or refused as a whole, so this is called before the insert/update rather than at render,
 * where the only options left are "wrong time" or "no time".
 */
function validateTimezone(config) {
  const tz = config && config.timezone;
  if (tz === undefined || tz === null || tz === '') return null;   // absent is fine: the panel's own clock (renderClock)
  if (isRealTimezone(tz)) return null;
  return `"${String(tz).slice(0, 60)}" is not a time zone. Use an IANA name such as Europe/Madrid, `
       + 'America/New_York or UTC — a country name or a GMT offset will not work.';
}

// A room display may only show a room of its OWN workspace: the id comes from a config blob a user
// typed, and the panel would otherwise read — and book — another tenant's room.
function validateRoomDisplay(type, config, workspaceId) {
  if (type !== 'room-display') return null;
  const id = config && config.room_id;
  if (!id) return null;   // an unconfigured display says so on screen
  const ok = workspaceId && db.prepare('SELECT 1 FROM rooms WHERE id = ? AND workspace_id = ?').get(String(id), workspaceId);
  return ok ? null : 'That room is not in this workspace.';
}

// A "Now serving" widget may only show a queue of its OWN workspace, for the same reason: its poll
// answers with whatever queue the config names (lib/queue/widget.js).
function validateQueueWidget(type, config, workspaceId) {
  if (type !== 'queue') return null;
  const id = config && config.queue_id;
  if (!id) return null;   // an unconfigured widget shows a dash
  const ok = workspaceId && db.prepare('SELECT 1 FROM queues WHERE id = ? AND workspace_id = ?').get(String(id), workspaceId);
  return ok ? null : 'That queue is not in this workspace.';
}

// A Curbside widget may only show a location of its OWN workspace, for the same reason.
function validateCurbsideWidget(type, config, workspaceId) {
  if (type !== 'curbside') return null;
  const id = config && config.location_id;
  if (!id) return null;   // an unconfigured widget shows its empty text
  const ok = workspaceId && db.prepare('SELECT 1 FROM curbside_locations WHERE id = ? AND workspace_id = ?').get(String(id), workspaceId);
  return ok ? null : 'That curbside location is not in this workspace.';
}

// Validate ISO date string format
function safeDateString(d) {
  if (!d) return '';
  return /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?/.test(d) ? d : '';
}

// Security: widget render output is public and CSP-exempt — see lib/widget-sanitize.js.

// List widgets accessible to the caller's current workspace, plus any
// platform-template rows (workspace_id IS NULL) shared with all workspaces.
// Phase 2.2d: workspace-scoped. Cross-workspace visibility comes from
// switch-workspace, not a special list branch.
router.get('/', (req, res) => {
  if (!req.workspaceId) return res.json([]);
  const widgets = db.prepare(
    // 'cap_alert' rows are the hidden cards of emergency feeds (lib/cap/feeds.js), not library widgets.
    "SELECT * FROM widgets WHERE (workspace_id = ? OR workspace_id IS NULL) AND widget_type != 'cap_alert' ORDER BY created_at DESC"
  ).all(req.workspaceId);
  res.json(widgets.map(redactWidgetRow));
});

// GHSA-rvxj 13.1: a news widget's feed address may not carry a user name or password. It is stored
// in a config every workspace member reads and, before the widget-id reference, was put on the
// public render page; the feed reader refuses such an address anyway, so the widget would only
// ever show nothing. Said at save time instead. Other bad addresses still save as before.
function rssFeedCredentialsError(type, config) {
  if (type !== 'rss' || !config || typeof config.feed_url !== 'string') return null;
  const news = require('../lib/news-feed');
  return news.hasCredentials(config.feed_url) ? news.CREDENTIALS_MESSAGE : null;
}

// Create widget in the caller's current workspace.
/*
 * #1277: a slide widget written through this API is held to the server's per-slide limit
 * (SLIDE_MAX_ELEMENTS, lib/slide-limits.js), like a deck save. Refused with 422, never cut down:
 * the renderer bounds a slide only at the much larger ceiling, so storing it as sent and drawing
 * fewer elements would be the silent loss #1277 is about.
 */
function oversizedSlide(res, widgetType, config) {
  if (widgetType !== 'slide' || !config || typeof config !== 'object' || Array.isArray(config)) return false;
  const limits = require('../lib/slide-limits');
  const problem = limits.checkSlide(config.template, config.fields);
  if (!problem) return false;
  res.status(422).json(limits.errorBody(problem));
  return true;
}

router.post('/', (req, res) => {
  if (!req.workspaceId) return res.status(403).json({ error: 'No workspace context. Switch to a workspace before creating widgets.' });
  if (denyReadOnly(req, res)) return;   // a read-only member cannot create (PUT/DELETE use checkWidgetWrite)
  const { widget_type } = req.body;
  if (!widget_type || !req.body.name) return res.status(400).json({ error: 'widget_type and name required' });
  if (typeof widget_type !== 'string') return res.status(400).json({ error: 'widget_type must be text', field: 'widget_type' });
  const name = asText(req.body.name);
  if (name === null) return res.status(400).json({ error: 'name must be text', field: 'name' });
  // config is an object; a JSON string of one (what GET returns) is taken as that object.
  const cfg = configFromBody(req.body.config);
  if (cfg.error) return res.status(400).json({ error: cfg.error });
  const config = cfg.value;
  if (!pluginRegistry.isAcceptedWidgetType(widget_type)) {
    return res.status(400).json({ error: 'Unknown widget_type' });
  }
  // A template widget's config is only ever built by lib/templates (POST /api/templates/:key/use),
  // which validates every value against the installed template. Here it would be a free blob.
  if (widget_type === 'template') {
    return res.status(400).json({ error: 'Create template widgets from the Templates library' });
  }
  // An emergency alert card exists only with its feed (lib/cap/feeds.js creates both together); a
  // card made here would have no feed behind it and could never be edited or removed from the library.
  if (widget_type === 'cap_alert') {
    return res.status(400).json({ error: 'Create emergency alert cards from Emergency feeds' });
  }
  if (oversizedSlide(res, widget_type, config)) return;
  const tzErr = validateTimezone(config);
  if (tzErr) return res.status(400).json({ error: tzErr });
  const feedErr = rssFeedCredentialsError(widget_type, config);
  if (feedErr) return res.status(400).json({ error: feedErr });
  let storedConfig = cleanCalendarConfig(widget_type, cleanRssConfig(widget_type, config));
  if (widget_type === 'cloud-doc') {
    const cd = cloudDocConfig(config);
    if (cd.error) return res.status(400).json({ error: cd.error });
    storedConfig = cd.config;
  }
  if (widget_type === 'bi-dashboard') {
    const bi = biConfigOrError(req.workspaceId, config);
    if (bi.error) return res.status(400).json({ error: bi.error });
    storedConfig = bi.config;
  }
  if (widget_type === 'social') {
    const sw = socialConfigOrError(req.workspaceId, config);
    if (sw.error) return res.status(400).json({ error: sw.error });
    storedConfig = sw.config;
  }
  const roomErr = validateRoomDisplay(widget_type, config, req.workspaceId);
  if (roomErr) return res.status(400).json({ error: roomErr });
  const queueErr = validateQueueWidget(widget_type, config, req.workspaceId);
  if (queueErr) return res.status(400).json({ error: queueErr });
  const curbErr = validateCurbsideWidget(widget_type, config, req.workspaceId);
  if (curbErr) return res.status(400).json({ error: curbErr });
  // #1006: an interactive kiosk's attract playlist must be one of this workspace's playlists.
  const attractErr = require('../lib/kiosk-attract').validate(db, widget_type, config, req.workspaceId);
  if (attractErr) return res.status(400).json({ error: attractErr, code: 'ATTRACT_INVALID' });

  const id = uuidv4();
  db.prepare('INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, req.user.id, req.workspaceId, widget_type, name, JSON.stringify(storedConfig || {}));

  require('../lib/revisions').recordCurrent(db, 'widget', id, { actor: require('../lib/releases').actorOf(req), summary: 'Created' });
  res.status(201).json(redactWidgetRow(db.prepare('SELECT * FROM widgets WHERE id = ?').get(id)));
});

/*
 * The bundled font catalogue, for the slide editor's font picker.
 *
 * ⚠️ SERVED RATHER THAN DUPLICATED IN THE FRONTEND. The editor previewing a family the renderer
 * does not have — or offering one it dropped — makes the tool a liar about the thing it exists to
 * show. One list, defined next to the files themselves.
 */
router.get('/slide-fonts', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.json({ fonts: require('../lib/slide-fonts').catalogue() });
});

/*
 * Enabled plugin widget types (plus their field schemas) for the dashboard picker.
 * Empty when plugins are off. Built-in types stay client-side so i18n does not move.
 */
router.get('/plugin-types', (req, res) => {
  res.json({ types: pluginRegistry.listWidgetTypes() });
});

router.get('/clock-defaults', (req, res) => {
  res.json({ timezone: serverTimezone() });
});

// Phase 2.2d: workspace-aware access.
// Platform-template widgets (workspace_id IS NULL) are readable by anyone
// authenticated and writable only by platform_admin.
//
// ⚠️ A WIDGET OF A WORKSPACE THE CALLER CANNOT REACH IS "NOT FOUND", THE SAME ANSWER AS AN UNKNOWN
//    ID. A 403 there told the caller the id exists in some other tenant. 403 is kept only where the
//    caller can see the widget and their role cannot change it (read-only member, a platform
//    template without platform_admin): that says nothing they could not already read. (The public
//    render/json routes answer for any id by design; ids are random UUIDs.)
function widgetNotFound(res) {
  res.status(404).json({ error: 'Widget not found' });
  return null;
}

function checkWidgetRead(req, res) {
  const widget = db.prepare('SELECT * FROM widgets WHERE id = ?').get(req.params.id);
  if (!widget) return widgetNotFound(res);
  if (!widget.workspace_id) return widget;
  const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(widget.workspace_id);
  const ctx = ws && resourceAccess(req, ws);
  if (!ctx) return widgetNotFound(res);
  return widget;
}

// CORPORATE: a widget head office's playlist plays may be changed or deleted only by a corporate
// author (duplicating one is a read, and stays open). Returns true when refused.
function corpMediaRefused(req, res, widget) {
  const corpGuard = require('../lib/corporate/guard');
  try { corpGuard.assertMediaWritable(req, 'widget', widget.id); return false; } catch (e) {
    if (corpGuard.send(res, e, req)) return true;
    throw e;
  }
}

function checkWidgetWrite(req, res) {
  const widget = db.prepare('SELECT * FROM widgets WHERE id = ?').get(req.params.id);
  if (!widget) return widgetNotFound(res);
  if (!widget.workspace_id) {
    if (!PLATFORM_ROLES.includes(req.user.role)) {
      res.status(403).json({ error: 'Platform admin required to modify shared widgets' }); return null;
    }
    return widget;
  }
  const ws = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(widget.workspace_id);
  const ctx = ws && resourceAccess(req, ws);
  if (!ctx) return widgetNotFound(res);
  if (!ctx.actingAs && ctx.workspaceRole === 'workspace_viewer') {
    res.status(403).json({ error: 'Read-only access' }); return null;
  }
  // An emergency feed's card belongs to the feed: edit or delete the feed instead.
  if (widget.widget_type === 'cap_alert') {
    res.status(409).json({ error: 'This is an emergency feed\'s alert card. Change it from Emergency feeds.', code: 'CAP_CARD' }); return null;
  }
  return widget;
}

/*
 * Duplicate a widget: a new, independent widget with the same type and settings — three screens,
 * three menus, without typing the first one in three times.
 *
 * ⚠️ THE COPY STAYS IN THE ORIGINAL'S WORKSPACE. Its config names that workspace's data sources and
 *    content by id/slug; landing it anywhere else would either break those or reach across tenants.
 * ⚠️ THE LIVE CONFIG IS COPIED, NEVER A PENDING DRAFT. With approval on, copying the draft would put
 *    unreviewed changes into a brand-new live widget — a way around review. The copy is what the
 *    original's screens are showing now; its first edit becomes a draft like any other.
 * ⚠️ A TEMPLATE WIDGET IS REBUILT, not copied as a blob — exactly what "Use…" and PUT do. Since the
 *    original was made, its template may have been revoked or uninstalled, unsigned code switched
 *    off, or an image/data source it names deleted.
 */
router.post('/:id/duplicate', (req, res) => {
  if (denyReadOnly(req, res)) return;
  const widget = checkWidgetWrite(req, res);
  if (!widget) return;
  if (widget.widget_type !== 'template' && !pluginRegistry.isAcceptedWidgetType(widget.widget_type)) {
    return res.status(400).json({ error: 'This widget type is not available on this server any more' });
  }
  let config;
  try { config = JSON.parse(widget.config || '{}'); } catch { config = {}; }
  if (widget.widget_type === 'template') {
    try {
      config = require('../lib/templates/widget').buildConfig(config.template, config.values, widget.workspace_id);
    } catch (e) {
      return res.status(e.status || 400).json({ error: e.message, param: e.param });
    }
  }
  const asked = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const name = (asked || `${widget.name} (copy)`).slice(0, 120);

  const id = uuidv4();
  db.prepare('INSERT INTO widgets (id, user_id, workspace_id, widget_type, name, config) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, req.user.id, widget.workspace_id, widget.widget_type, name, JSON.stringify(config));
  require('../lib/revisions').recordCurrent(db, 'widget', id, {
    actor: require('../lib/releases').actorOf(req),
    summary: `Duplicated from "${String(widget.name).slice(0, 120)}"`,
  });
  res.status(201).json(redactWidgetRow(db.prepare('SELECT * FROM widgets WHERE id = ?').get(id)));
});

// Get widget
router.get('/:id', (req, res) => {
  const widget = checkWidgetRead(req, res);
  if (!widget) return;
  const result = redactWidgetRow(widget);
  if (widget.widget_type === 'slide') {
    const sources = require('../lib/slide-widget-sources').slideWidgetSources(db, widget.workspace_id, [widget.id]);
    result.slide_source = sources.get(widget.id) || null;
  }
  res.json(result);
});

// Update widget
router.put('/:id', (req, res) => {
  const widget = checkWidgetWrite(req, res);
  if (!widget) return;
  if (corpMediaRefused(req, res, widget)) return;

  const name = req.body.name === undefined || req.body.name === null ? req.body.name : asText(req.body.name);
  if (name === null && req.body.name !== null) return res.status(400).json({ error: 'name must be text', field: 'name' });
  // config is an object; a JSON string of one (what GET returns) is taken as that object, so a
  // GET-modify-PUT round trip stores it once instead of encoding it a second time.
  const cfg = configFromBody(req.body.config);
  if (cfg.error) return res.status(400).json({ error: cfg.error });
  let config = cfg.value;
  if (config && typeof config === 'object' && !Array.isArray(config)) {
    config = mergeSecrets(config, storedWidgetConfig(widget), fieldsForWidget(widget.widget_type));
  }
  /*
   * ⚠️ A TEMPLATE WIDGET'S CONFIG IS RE-BUILT, NEVER STORED AS SENT. Its values are checked against
   * the installed template (types, the workspace's own images and data sources) and the template
   * key cannot be pointed at something else by editing the blob.
   */
  if (widget.widget_type === 'template' && config) {
    try {
      const stored = storedWidgetConfig(widget);
      config = require('../lib/templates/widget').buildConfig(stored.template, config.values, widget.workspace_id,
        { fill_zone: config.fill_zone === undefined ? stored.fill_zone === true : config.fill_zone === true });
    } catch (e) {
      return res.status(e.status || 400).json({ error: e.message, param: e.param });
    }
  }
  if (config && oversizedSlide(res, widget.widget_type, config)) return;
  const tzErr = validateTimezone(config);
  if (tzErr) return res.status(400).json({ error: tzErr });
  const feedErr = rssFeedCredentialsError(widget.widget_type, config);
  if (feedErr) return res.status(400).json({ error: feedErr });
  config = cleanCalendarConfig(widget.widget_type, cleanRssConfig(widget.widget_type, config));
  if (widget.widget_type === 'cloud-doc' && config) {
    const cd = cloudDocConfig(config);
    if (cd.error) return res.status(400).json({ error: cd.error });
    config = cd.config;
  }
  if (widget.widget_type === 'bi-dashboard' && config) {
    const bi = biConfigOrError(widget.workspace_id, config);
    if (bi.error) return res.status(400).json({ error: bi.error });
    config = bi.config;
  }
  if (widget.widget_type === 'social' && config) {
    const sw = socialConfigOrError(widget.workspace_id, config);
    if (sw.error) return res.status(400).json({ error: sw.error });
    config = sw.config;
  }
  const roomErr = config ? validateRoomDisplay(widget.widget_type, config, widget.workspace_id) : null;
  if (roomErr) return res.status(400).json({ error: roomErr });
  const queueErr = config ? validateQueueWidget(widget.widget_type, config, widget.workspace_id) : null;
  if (queueErr) return res.status(400).json({ error: queueErr });
  const curbErr = config ? validateCurbsideWidget(widget.widget_type, config, widget.workspace_id) : null;
  if (curbErr) return res.status(400).json({ error: curbErr });
  const attractErr = config ? require('../lib/kiosk-attract').validate(db, widget.widget_type, config, widget.workspace_id) : null;
  if (attractErr) return res.status(400).json({ error: attractErr, code: 'ATTRACT_INVALID' });

  /*
   * Approval on: the edit becomes a DRAFT. Players keep rendering `config` (their rev is
   * updated_at, which does not move), the editor shows the draft, and the draft goes live only
   * through a reviewed submission (lib/releases.js releaseWidgetDraft). Approval off: in place,
   * exactly as before, plus a revision so history knows what was saved.
   */
  const policy = require('../lib/release-policy');
  const revisions = require('../lib/revisions');
  const actor = require('../lib/releases').actorOf(req);
  if (widget.workspace_id && policy.approvalRequired(db, widget.workspace_id)) {
    const current = revisions.parseJson(widget.draft_config, null) || { name: widget.name, config: JSON.parse(widget.config || '{}') };
    const draft = { name: name || current.name, config: config || current.config };
    db.prepare('UPDATE widgets SET draft_config = ? WHERE id = ?').run(JSON.stringify(draft), req.params.id);
    revisions.recordCurrent(db, 'widget', req.params.id, { actor, summary: 'Saved draft' });
    return res.json({ ...redactWidgetRow(db.prepare('SELECT * FROM widgets WHERE id = ?').get(req.params.id)), draft: true, pending_review: true });
  }
  if (name) db.prepare('UPDATE widgets SET name = ?, updated_at = strftime(\'%s\',\'now\') WHERE id = ?').run(name, req.params.id);
  if (config) db.prepare('UPDATE widgets SET config = ?, updated_at = strftime(\'%s\',\'now\') WHERE id = ?').run(JSON.stringify(config), req.params.id);
  revisions.recordCurrent(db, 'widget', req.params.id, { actor, summary: 'Saved' });

  // Push the change to any display currently showing this widget. Editing a widget used to
  // notify nothing at all: the render endpoint serves live config, but a player that already has
  // the widget on screen keeps its WebView (deliberately — re-navigating a widget every duration
  // is a visible flash and destroys widget state). With no push and no change to the URL, an edit
  // reached the screen only when the app was restarted. Reported on #234: "I changed the text and
  // the new text did not appear on the screen. I had to close the app and then open again."
  //
  // The push is what makes it prompt; the rev in the payload is what makes the player reload.
  try {
    const io = req.app.get('io');
    if (io) {
      const { buildPlaylistPayload } = require('../ws/deviceSocket');
      const commandQueue = require('../lib/command-queue');
      // ⚠️ Resolved AND nesting-aware — see lib/devices-playing.js. This joined on
      // devices.playlist_id, which is NULL for a screen that inherits, and looked only at the
      // top-level rows, so a widget inside a nested playlist matched nothing either. Both cases
      // meant an edited widget simply never reached those screens.
      for (const id of devicesPlayingWidget(req.params.id)) {
        commandQueue.queueOrEmitPlaylistUpdate(io.of('/device'), id, buildPlaylistPayload);
      }
    }
  } catch (e) { /* best-effort; the heartbeat refresh still picks it up */ }

  res.json(redactWidgetRow(db.prepare('SELECT * FROM widgets WHERE id = ?').get(req.params.id)));
});

/*
 * Mark a menu-board item sold out (or back on) without opening the editor: the button a manager
 * taps on a phone, or a till system calling the API when an item runs out.
 *
 * ⚠️ OPERATIONAL, SO IT GOES LIVE EVEN WHEN APPROVAL IS ON. "We are out of salmon" cannot wait for
 * a review, and it changes availability, not content. It is applied to the live config AND to a
 * pending draft (so publishing the draft later cannot undo it), recorded in history, and pushed to
 * the screens showing the menu. Items from a data source are changed in the sheet, not here.
 */
router.patch('/:id/menu-items/:itemId', (req, res) => {
  const widget = checkWidgetWrite(req, res);
  if (!widget) return;
  if (widget.widget_type !== 'menu-board') return res.status(400).json({ error: 'Not a menu board' });
  if (typeof (req.body || {}).sold_out !== 'boolean') return res.status(400).json({ error: 'sold_out must be true or false' });
  const menu = require('../lib/menu-board');
  // The LIVE config, not storedWidgetConfig (which prefers a pending draft): writing a draft's
  // config back as live would publish an unreviewed edit along with the sold-out flag.
  let config;
  try { config = JSON.parse(widget.config || '{}'); } catch { config = {}; }
  if (config.source && config.source.slug) {
    return res.status(409).json({ error: 'This menu comes from a data source. Change the item there.', code: 'MENU_FROM_DATA_SOURCE' });
  }
  const item = menu.findItem(config, req.params.itemId);
  if (!item) return res.status(404).json({ error: 'Item not found' });
  item.sold_out = req.body.sold_out;
  db.transaction(() => {
    db.prepare("UPDATE widgets SET config = ?, updated_at = MAX(updated_at + 1, CAST(strftime('%s','now') AS INTEGER)) WHERE id = ?")
      .run(JSON.stringify(config), widget.id);
    if (widget.draft_config) {
      try {
        const draft = JSON.parse(widget.draft_config);
        const dItem = draft && menu.findItem(draft.config, req.params.itemId);
        if (dItem) { dItem.sold_out = req.body.sold_out; db.prepare('UPDATE widgets SET draft_config = ? WHERE id = ?').run(JSON.stringify(draft), widget.id); }
      } catch (_) { /* a draft we cannot read is left as it is */ }
    }
  })();
  require('../lib/revisions').recordCurrent(db, 'widget', widget.id, {
    actor: require('../lib/releases').actorOf(req),
    summary: `${req.body.sold_out ? 'Sold out' : 'Back on'}: ${String(item.name || '').slice(0, 80)}`,
  });
  try {
    const io = req.app.get('io');
    if (io) {
      const { buildPlaylistPayload } = require('../ws/deviceSocket');
      const commandQueue = require('../lib/command-queue');
      for (const id of devicesPlayingWidget(widget.id)) commandQueue.queueOrEmitPlaylistUpdate(io.of('/device'), id, buildPlaylistPayload);
    }
  } catch (_) { /* best effort */ }
  res.json({ success: true, item: { id: item.id, name: item.name, sold_out: item.sold_out } });
});

/*
 * bi-dashboard config, validated as a whole at save time (lib/bi/widget.js). The connection must
 * belong to the widget's own organization — the id is a value an editor typed.
 */
function biConfigOrError(workspaceId, config) {
  try {
    const orgId = require('../lib/bi/connections').orgOfWorkspace(db, workspaceId);
    return { config: require('../lib/bi/widget').normaliseConfig(db, orgId, config) };
  } catch (e) {
    return { error: e.message };
  }
}

/*
 * social wall config (lib/social/widget.js): the feed must be one of the widget's own workspace's.
 */
function socialConfigOrError(workspaceId, config) {
  try { return { config: require('../lib/social/widget').normaliseConfig(db, workspaceId, config) }; }
  catch (e) { return { error: e.message }; }
}

/*
 * ⚠️ PUBLIC, LIKE /render: a wall's page is a null-origin frame and cannot carry a session. What
 * they hand out is what the wall shows anyway — its visible posts, and the images those posts use.
 *
 * Bounded per CALLER and, much more generously, per widget. A single per-widget budget was a budget
 * for the whole fleet: past ~120 screens on one wall, polls got 429 and screens kept stale posts.
 * The per-caller cap is per address, and so per SITE behind a NAT (signage egresses through one
 * address), which is why it is sized for a large venue rather than one screen. The answer itself
 * comes from a short server-side cache (lib/social/widget.js cachedPayload), so a big fleet costs
 * one feed query per interval whatever these allow.
 */
const socialLimiter = require('../lib/bounded-snapshot-store').createStore({ max: 20000, ttlMs: 60_000 });
const SOCIAL_LIMITS = {
  data: { caller: 600, widget: 30000 },   // a screen polls every 2 minutes: 600/min is ~1200 screens behind one address
  media: { caller: 3000, widget: 120000 }, // a wall's first load is up to ~50 images per screen
};
function socialRateLimited(req, kind, widgetId) {
  const hit = (key, max) => {
    const win = socialLimiter.get(key) || { receivedAt: Date.now(), n: 0 };
    win.n += 1;
    socialLimiter.set(key, win);
    return win.n > max;
  };
  const lim = SOCIAL_LIMITS[kind];
  const ip = req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
  // The caller's own budget first: one noisy address must not spend the wall's.
  if (hit(`${kind}:${widgetId}:${ip}`, lim.caller)) return true;
  return hit(`${kind}:${widgetId}`, lim.widget);
}

function liveSocialWidget(req, res) {
  const widget = db.prepare('SELECT * FROM widgets WHERE id = ?').get(req.params.id);
  res.removeHeader('X-Frame-Options');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (!widget || widget.widget_type !== 'social') { res.status(404).json({ error: 'Not a social wall' }); return null; }
  let config = {};
  try { config = JSON.parse(widget.config || '{}'); } catch { config = {}; }
  return { widget, config };
}

router.get('/:id/social.json', (req, res) => {
  const got = liveSocialWidget(req, res);
  if (!got) return;
  res.setHeader('Cache-Control', 'no-store');
  if (socialRateLimited(req, 'data', got.widget.id)) return res.status(429).json({ error: 'Too many requests' });
  res.json(require('../lib/social/widget').cachedPayload(db, got.widget, got.config));
});

router.get('/:id/social-media/:hash', (req, res) => {
  const got = liveSocialWidget(req, res);
  if (!got) return;
  const media = require('../lib/social/media');
  const hash = String(req.params.hash || '');
  if (!media.HASH_RE.test(hash)) return res.status(404).end();
  if (socialRateLimited(req, 'media', got.widget.id)) return res.status(429).end();
  // Only an image one of THIS wall's visible posts uses: this is not a general file server.
  const feedId = String(got.config.feed_id || '');
  const used = db.prepare(`SELECT 1 FROM social_posts p JOIN social_feeds f ON f.id = p.feed_id
      WHERE p.feed_id = ? AND f.workspace_id = ? AND p.status = 'approved' AND (p.author_avatar = ? OR p.media LIKE ?) LIMIT 1`)
    .get(feedId, got.widget.workspace_id, hash, `%"${hash}"%`);
  const m = used ? media.lookup(db, hash) : null;
  if (!m) return res.status(404).end();
  res.setHeader('Content-Type', m.mime);
  // Content-addressed by source URL; loaded by an opaque-origin page, so CORP must allow it.
  res.setHeader('Cache-Control', 'public, max-age=604800');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.sendFile(m.file);
});

function liveBiWidget(req, res) {
  const widget = db.prepare('SELECT * FROM widgets WHERE id = ?').get(req.params.id);
  res.removeHeader('X-Frame-Options');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (!widget || widget.widget_type !== 'bi-dashboard') { res.status(404).json({ error: 'Not a dashboard widget' }); return null; }
  let config = {};
  try { config = JSON.parse(widget.config || '{}'); } catch { config = {}; }
  return { widget, config };
}

/*
 * ⚠️ PUBLIC, LIKE /render (a screen's widget page is a null-origin frame and cannot carry a session),
 * so both of these are bounded: an address that leaks lets someone view the dashboard — as the screen
 * does — but not make this server hammer Grafana or mint tokens without limit.
 *
 * ⚠️ WHAT IS COUNTED IS WORK, NOT VIEWS. A cached image or embed token is served without counting:
 * a per-widget limit on every request meant a big fleet on one dashboard got 429s, and anyone with
 * a widget id could spend that budget and blank every screen showing it. Only a call that would
 * reach Grafana / Power BI (or mint a Tableau JWT) is counted, twice: per caller — the page holds no
 * identity, so that is the address it came from — and, more generously, per widget, which is the cap
 * on what one dashboard can cost upstream.
 */
const biLimiter = require('../lib/bounded-snapshot-store').createStore({ max: 20000, ttlMs: 60_000 });
function biRateLimited(key, max) {
  // A fixed one-minute window: the store expires an entry 60s after its receivedAt.
  const win = biLimiter.get(key) || { receivedAt: Date.now(), n: 0 };
  win.n += 1;
  biLimiter.set(key, win);
  return win.n > max;
}
const BI_LIMITS = {
  img: { caller: 30, widget: 120 },   // Grafana renders (cache misses only)
  pbi: { caller: 10, widget: 30 },    // Power BI GenerateToken (cache misses only; ~1/hour normally)
  tab: { caller: 60, widget: 1200 },  // Tableau JWTs: every call, but signing one is local and cheap
};
function biUpstreamAllowed(kind, req, widgetId) {
  const l = BI_LIMITS[kind];
  if (biRateLimited(`${kind}:${widgetId}:${req.ip || ''}`, l.caller)) return false;
  return !biRateLimited(`${kind}:${widgetId}`, l.widget);
}

// The latest Grafana render for a dashboard widget. The token never leaves this server.
router.get('/:id/bi-image.png', async (req, res) => {
  const got = liveBiWidget(req, res);
  if (!got) return;
  const { widget, config } = got;
  if (config.provider !== 'grafana' || config.mode === 'public') return res.status(404).json({ error: 'Not a Grafana image dashboard' });
  const conn = require('../lib/bi/connections').forWidget(db, widget, config);
  if (!conn || conn.kind !== 'grafana') return res.status(404).json({ error: 'No connection' });
  try {
    const grafana = require('../lib/bi/grafana');
    const img = await grafana.imageFor(widget.id, conn, grafana.normaliseWidgetConfig(config),
      { width: req.query.w, height: req.query.h },
      { refreshSec: config.refresh_sec, beforeFetch: () => biUpstreamAllowed('img', req, widget.id) });
    res.setHeader('Content-Type', img.type);
    res.setHeader('Cache-Control', 'private, max-age=30');
    // Loaded by the widget page, a sandboxed (opaque-origin) document: same-origin CORP blocks it.
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    if (img.stale) res.setHeader('X-Dashboard-Stale', '1');
    res.send(img.buf);
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    if (e.status === 429) return res.status(429).json({ error: 'Too many requests' });
    console.warn(`[bi] grafana render for widget ${widget.id}: ${e.message}`);
    res.status(502).json({ error: 'The dashboard could not be rendered' });
  }
});

// A fresh Power BI embed token / Tableau JWT for a dashboard widget's page. Never a secret.
router.get('/:id/bi-token', async (req, res) => {
  const got = liveBiWidget(req, res);
  if (!got) return;
  const { widget, config } = got;
  res.setHeader('Cache-Control', 'no-store');
  try {
    const kind = config.provider === 'tableau' ? 'tab' : 'pbi';
    res.json(await require('../lib/bi/widget').tokenFor(db, widget, config, { beforeFetch: () => biUpstreamAllowed(kind, req, widget.id) }));
  } catch (e) {
    if (e.status === 404) return res.status(404).json({ error: e.message });
    if (e.status === 429) return res.status(429).json({ error: 'Too many requests' });
    console.warn(`[bi] token for widget ${widget.id}: ${e.message}`);
    res.status(502).json({ error: 'The dashboard service did not issue a token' });
  }
});

// Delete widget
router.delete('/:id', async (req, res) => {
  const widget = checkWidgetWrite(req, res);
  if (!widget) return;
  if (corpMediaRefused(req, res, widget)) return;
  /*
   * GHSA-rvxj 9.1: as for content (routes/content.js liveDeleteRefusal). Under review, a widget a
   * published playlist plays is live playback: deleting it blanks that slot on every screen with no
   * reviewer. Only a reviewer or workspace admin may; an editor unpublishes it through review first.
   */
  const refusal = require('../lib/release-policy').liveDeleteRefusal(db, { workspaceId: widget.workspace_id, kind: 'widget', id: widget.id, label: widget.name, user: req.user });
  if (refusal) return res.status(403).json({ error: refusal, code: 'review_required' });
  await require('../lib/detach-plays').detachPlays(db, 'widget_id', widget.id);   // its plays, without stopping every screen
  db.prepare('DELETE FROM widgets WHERE id = ?').run(req.params.id);
  require('../lib/library-folders').forget(db, 'widget', req.params.id);   // #796: where it was filed
  res.json({ success: true });
});

const KNOWN_WIDGET_TYPES = new Set(BUILTIN_WIDGET_TYPES);

/*
 * A cloud-doc's config is REBUILT from the pasted link (lib/cloud-docs.js), never stored as sent: the
 * stored URL is the one players frame with allow-same-origin, so it must be one we constructed on an
 * allowlisted provider host. Returns { config } or { error }.
 */
function cloudDocConfig(config) {
  const c = config && typeof config === 'object' ? config : {};
  try {
    const n = require('../lib/cloud-docs').normaliseCloudDoc(c.url, { delaySec: c.delay_sec, refreshMin: c.refresh_min });
    const zoom = Math.min(Math.max(Number(c.zoom) || 100, 25), 400);
    const background = require('../lib/safe-color').backgroundColor(c.background);
    return { config: { ...n, zoom, background } };
  } catch (e) {
    return { error: e.message };
  }
}

function legacyStaticPage(title, content, config = {}) {
  const fg = safeCss(config.color, '#f4f4f5');
  const bg = safeCss(config.background, '#111827');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>
*{box-sizing:border-box}html,body{width:100%;height:100%;margin:0;overflow:hidden}body{background:${bg};color:${fg};font-family:Arial,Helvetica,sans-serif;padding:4.5vmin}.st-title{margin:0 0 2vmin;text-align:center;font-size:6vmin;line-height:1.1}.st-sub{margin:-1vmin 0 3vmin;text-align:center;opacity:.72;font-size:2.5vmin}.st-section{margin:2.4vmin 0}.st-section h2{margin:0 0 1.1vmin;border-bottom:2px solid rgba(255,255,255,.25);padding-bottom:.7vmin;font-size:3.4vmin}.st-row{padding:.8vmin 0;border-bottom:1px solid rgba(255,255,255,.12);font-size:2.6vmin;line-height:1.25}.st-id{display:inline-block;min-width:4em;font-weight:bold}.st-muted{opacity:.7}.st-price{float:right;font-weight:bold;margin-left:2vmin}.st-news{padding:1.3vmin 0;border-bottom:1px solid rgba(255,255,255,.14);font-size:3vmin;line-height:1.3}.st-note{font-size:2vmin;opacity:.7;margin-top:.35vmin}.st-empty{padding:10vmin 2vmin;text-align:center;font-size:3vmin;opacity:.7}
</style></head><body>${content}</body></html>`;
}

function renderLegacyDirectoryBoard(c) {
  c = c || {};
  const categories = Array.isArray(c.categories) ? c.categories : [];
  const body = categories.map((category) => {
    const entries = Array.isArray(category && category.entries) ? category.entries : [];
    const rows = entries.map((entry) => `<div class="st-row${entry && entry.available ? '' : ' st-muted'}"><span class="st-id">${escapeHtml(String(entry && entry.identifier || ''))}</span>${escapeHtml(String(entry && entry.name || ''))}${entry && entry.subtitle ? `<div class="st-note">${escapeHtml(String(entry.subtitle))}</div>` : ''}</div>`).join('');
    return `<section class="st-section"><h2>${escapeHtml(String(category && category.name || 'Directory'))}</h2>${rows || '<div class="st-empty">No entries</div>'}</section>`;
  }).join('');
  return legacyStaticPage(c.title || 'Directory', `<h1 class="st-title">${escapeHtml(c.title || 'Directory')}</h1>${c.footer_text ? `<div class="st-sub">${escapeHtml(String(c.footer_text))}</div>` : ''}${body || '<div class="st-empty">No directory entries</div>'}`, c);
}

function renderLegacyDirectorySearch(c, workspaceId) {
  c = c || {};
  // A directory-search widget is allowed to reuse a directory only in its own
  // workspace. The render endpoint is intentionally public to paired players,
  // so the resource relationship itself must carry the tenant boundary.
  const source = c.source_widget_id && workspaceId
    && db.prepare('SELECT config FROM widgets WHERE id = ? AND workspace_id = ?').get(c.source_widget_id, workspaceId);
  if (!source) return legacyStaticPage('Directory search', '<div class="st-empty">Directory source not found</div>', c);
  let sourceConfig = {};
  try { sourceConfig = JSON.parse(source.config || '{}'); } catch (_) {}
  return renderLegacyDirectoryBoard({ ...sourceConfig, title: c.title || sourceConfig.title || 'Directory search' });
}

function renderLegacyRSS(c, snapshot = null) {
  const r = rssConfig(c || {});
  const news = require('../lib/news-feed');
  const source = snapshot || (r.feedUrl ? news.peek(r.feedUrl, r.mode) : null);
  const payload = source ? news.screenPayload(source, { max: r.maxItems, images: false }) : null;
  const items = [...r.messages.map((m) => ({ title: m.text })), ...(payload && Array.isArray(payload.items) ? payload.items : [])];
  const body = items.map((item) => `<div class="st-news">${escapeHtml(String(item.title || ''))}${item.summary ? `<div class="st-note">${escapeHtml(String(item.summary))}</div>` : ''}</div>`).join('');
  return legacyStaticPage('News', body || '<div class="st-empty">Waiting for feed data…</div>', c);
}

function renderLegacyMenuBoard(config, opts = {}) {
  const menu = require('../lib/menu-board').normalise(config, opts);
  const sections = menu.sections.map((section) => {
    const rows = section.items.filter((item) => !item.hidden && !(item.sold_out && menu.sold_out === 'hide')).map((item) => {
      const prices = item.prices.map((price) => require('../lib/menu-board').formatPrice(price, menu)).join(' / ');
      return `<div class="st-row${item.sold_out ? ' st-muted' : ''}">${escapeHtml(item.name)}${prices ? `<span class="st-price">${escapeHtml(prices)}</span>` : ''}${item.description && menu.show_descriptions ? `<div class="st-note">${escapeHtml(item.description)}</div>` : ''}</div>`;
    }).join('');
    return `<section class="st-section"><h2>${escapeHtml(section.name || 'Menu')}</h2>${rows || '<div class="st-empty">No available items</div>'}</section>`;
  }).join('');
  return legacyStaticPage(menu.title || 'Menu', `${menu.title ? `<h1 class="st-title">${escapeHtml(menu.title)}</h1>` : ''}${menu.subtitle ? `<div class="st-sub">${escapeHtml(menu.subtitle)}</div>` : ''}${sections || '<div class="st-empty">The menu is empty.</div>'}`, { ...config, background: require('../lib/menu-board').THEMES[menu.theme].bg, color: require('../lib/menu-board').THEMES[menu.theme].fg });
}

/* A social wall's normal renderer polls and animates cards. Snapshotting the
 * already-approved server-side posts gives the legacy package readable offline
 * content without granting its file:// page a live network dependency. */
function renderLegacySocial(widget, config, snapshot) {
  let data = snapshot;
  if (!data) {
    try { data = require('../lib/social/widget').payload(db, widget, config); }
    catch (_) { data = { configured: false, posts: [] }; }
  }
  const posts = Array.isArray(data && data.posts) ? data.posts : [];
  const rows = posts.slice(0, 8).map((post) => {
    const who = [post.a, post.h].filter(Boolean).join(' ');
    const network = post.n ? ` · ${String(post.n).toUpperCase()}` : '';
    return `<div class="st-news">${who ? `<strong>${escapeHtml(who)}${escapeHtml(network)}</strong><br>` : ''}${escapeHtml(String(post.t || ''))}</div>`;
  }).join('');
  const title = config && config.title ? String(config.title) : 'Social wall';
  const empty = data && data.configured ? 'No approved posts are available.' : 'Choose a social feed for this wall.';
  return legacyStaticPage(title, `<h1 class="st-title">${escapeHtml(title)}</h1>${rows || `<div class="st-empty">${empty}</div>`}`, config || {});
}

/*
 * The full room panel is interactive and continuously polls the server. That
 * does not survive the DB48E's cached file:// widget path, so the SSSP3 route
 * emits a readable, display-only snapshot. The normal panel remains unchanged
 * for connected and interactive players.
 */
function renderLegacyRoomDisplay(config, initial) {
  const state = initial && initial.room ? initial : null;
  const room = state && state.room;
  const now = state && Number(state.server_now) ? Number(state.server_now) : Date.now();
  const events = state && Array.isArray(state.events) ? state.events : [];
  let current = null;
  let next = null;
  for (const event of events) {
    if (!event || event.free) continue;
    if (Number(event.start) <= now && Number(event.end) > now) { current = event; break; }
    if (Number(event.start) > now && (!next || Number(event.start) < Number(next.start))) next = event;
  }
  const timezone = room && room.timezone ? String(room.timezone) : 'UTC';
  const time = (value) => {
    try { return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: timezone }).format(new Date(value)); }
    catch (_) { return new Date(value).toISOString().slice(11, 16); }
  };
  const title = room && room.name ? String(room.name) : 'Room display';
  const detail = current
    ? `Until ${time(current.end)}${current.title ? ` · ${escapeHtml(String(current.title))}` : ''}`
    : (next ? `Next: ${time(next.start)}${next.title ? ` · ${escapeHtml(String(next.title))}` : ''}` : 'No more meetings today');
  const schedule = events.filter((event) => event && !event.free && Number(event.end) > now).slice(0, 6).map((event) =>
    `<div class="st-row"><span class="st-id">${escapeHtml(time(event.start))}</span>${escapeHtml(String(event.title || (event.private ? 'Reserved' : 'Meeting')))}</div>`
  ).join('');
  return legacyStaticPage(title, `<h1 class="st-title">${escapeHtml(title)}</h1><div class="st-sub">${escapeHtml(timezone)}</div><div class="st-empty"><strong>${current ? 'BUSY' : 'AVAILABLE'}</strong><br>${detail}</div>${schedule ? `<section class="st-section"><h2>Today</h2>${schedule}</section>` : ''}`, config || {});
}

function legacyLinkedWidget(url, origin, workspaceId) {
  if (!url || !origin || !workspaceId) return null;
  try {
    const target = new URL(String(url), origin);
    if (target.origin !== new URL(origin).origin) return null;
    const match = /^\/api\/widgets\/([a-f0-9-]+)\/render$/i.exec(target.pathname);
    if (!match) return null;
    const widget = db.prepare('SELECT * FROM widgets WHERE id = ? AND workspace_id = ?').get(match[1], workspaceId);
    if (!widget) return null;
    return { widget, config: JSON.parse(widget.config || '{}') };
  } catch (_) { return null; }
}

function renderLegacyLinkedWidget(linked, opts) {
  const widget = linked.widget;
  const config = linked.config;
  const common = {
    ...opts, workspaceId: widget.workspace_id,
    resolveImage: imageResolverFor(widget),
    resolvePoster: posterResolverFor(widget),
    resolveFont: require('./fonts').fontResolverFor(widget),
    resolveData: dataResolverFor(widget),
  };
  // Linked widgets must use the saved widget's resolvers, not the preview
  // switch: templates otherwise lose their images, fonts and data bindings.
  // ⚠️ Returns the whole { html, csp }, not .html: /render is CSP-exempt in server.js, so
  // without the template's own `sandbox allow-scripts` CSP the author's JS would run
  // top-level on the dashboard origin from a public URL. The caller must apply out.csp.
  if (widget.widget_type === 'template') return require('../lib/templates/widget').renderTemplateWidget(widget, {
    origin: opts.origin, resolveImage: common.resolveImage, resolveFont: common.resolveFont, resolveData: common.resolveData,
  });
  if (widget.widget_type === 'cap_alert') {
    const feed = config.feed_id && db.prepare('SELECT * FROM cap_feeds WHERE id = ? AND workspace_id = ?').get(config.feed_id, widget.workspace_id);
    return require('../lib/cap/card').renderCard(feed ? require('../lib/cap/feeds').liveAlerts(db, feed) : [], { title: feed ? feed.name : 'Emergency alert' });
  }
  if (widget.widget_type === 'room-display') {
    // A static legacy snapshot must be truthful.  Rendering with null state
    // labels every room AVAILABLE, so use the same workspace-scoped room and
    // panel-state path as the direct room-display renderer.
    const room = config.room_id && db.prepare('SELECT * FROM rooms WHERE id = ? AND workspace_id = ?').get(String(config.room_id), widget.workspace_id);
    const rooms = require('../lib/rooms/service');
    return (room ? rooms.panelState(room) : Promise.resolve(null))
      .catch(() => null)
      .then((initial) => renderLegacyRoomDisplay(config, initial));
  }
  return renderWidgetHtml(widget.widget_type, config, common);
}

/* The first language a screen is set to show (lib/sign-translate.js), or null. Never fatal. */
function screenLang(deviceId, workspaceId) {
  if (!deviceId || !workspaceId) return null;
  try {
    const pref = require('../lib/sign-translate').screenLanguage(db, String(deviceId), workspaceId);
    return pref && pref.langs && pref.langs[0] ? pref.langs[0] : null;
  } catch (_) { return null; }
}

function renderWidgetHtml(type, config, opts = {}) {
  const iframeSandbox = opts.iframeSandbox || 'allow-scripts';
  config = config || {};
  switch (type) {
    case 'clock': return renderClock(config, opts.legacyDataFrame === true);
    case 'weather': return renderWeather(config, opts.weatherSnapshot, opts.legacyDataFrame === true);
    case 'radar': return require('../lib/radar/widget').previewHtml(config, { origin: opts.origin });
    case 'rss': return opts.legacyDataFrame ? renderLegacyRSS(config) : renderRSS(config, { seed: opts.seed });
    case 'text': return renderText(config, iframeSandbox, opts.legacyDataFrame === true);
    case 'webpage': return renderWebpage(config, iframeSandbox, opts.origin, opts.legacyDataFrame === true);
    // The embedded renderer passes the workspace and gets a self-contained snapshot; otherwise this is
    // the editor's Preview (a saved wall's /render is handled above).
    case 'social': return opts.workspaceId && config && config.feed_id
      ? require('../lib/social/widget').renderSnapshot(require('../db/database').db, opts.workspaceId, config)
      : require('../lib/social/widget').previewHtml(config);
    case 'directory-board': return opts.legacyDataFrame ? renderLegacyDirectoryBoard(config) : renderDirectoryBoard(config);
    case 'menu-board': {
      // QA pass 7: prices are formatted in the screen's language unless the menu names a number format.
      const menuOpts = { dataMap: config && config.source && config.source.slug && opts.workspaceId ? require('../lib/data-sources/service').getWorkspaceDataMapSync(opts.workspaceId) : null, locale: opts.language || null };
      return opts.legacyDataFrame ? renderLegacyMenuBoard(config, menuOpts) : require('../lib/menu-board').renderMenuBoard(config, menuOpts);
    }
    case 'directory-search': return opts.legacyDataFrame ? renderLegacyDirectorySearch(config, opts.workspaceId) : renderDirectorySearch(config);
    case 'cloud-doc': return require('../lib/cloud-docs').renderCloudDoc(config);
    case 'diag-smoothness': return renderDiagSmoothness(config);
    // Only reached by the editor's Preview (a sample number, no polling): a saved widget's /render is handled above.
    case 'queue': return require('../lib/queue/widget').renderQueueWidget({ config });
    // Only reached by the editor's Preview (sample rows, no polling): a saved widget's /render is handled above.
    case 'curbside': return require('../lib/curbside/widget').renderCurbsideWidget({ config });
    // Only reached by the editor's Preview: a saved widget's /render is handled above.
    case 'bi-dashboard': return require('../lib/bi/widget').previewHtml(config);
    // The editor's Preview, with the caller's own workspace's calendars (a saved widget's /render is handled above).
    case 'calendar': return require('../lib/calendar-widget').renderCalendarWidget(config, { resolveData: opts.resolveData });
    /*
     * ⚠️ THE ONLY WIDGET WHOSE CONTENT IS NOT BAKED INTO ITS CONFIG. A slide keeps its layout in
     * `config.template` and its words in `config.fields`, and they are joined here — which is what
     * makes it possible to come back and change a headline without rebuilding the layout, and
     * therefore what makes editing one later work at all. See lib/slide-render.js.
     */
    /*
     * #940: a photo bound to a data source field is resolved to the library item the server
     * downloaded for it (lib/data-sources/images.js), before the renderer sees the config. Same
     * object back for a slide without a binding, so its page is byte for byte what it was.
     */
    case 'slide': return slideRender.renderSlideHtml(opts.workspaceId ? require('../lib/data-sources/images').applyToSlideConfig(config, opts.workspaceId) : config, {
      resolveImage: opts.resolveImage, resolveFont: opts.resolveFont, resolvePoster: opts.resolvePoster,
      resolveData: opts.resolveData, dataSources: opts.dataSources,
      fieldMarkers: opts.fieldMarkers,   // #790
      timezone: opts.timezone,
      clockTimezone: opts.clockTimezone,
      wall: opts.wall,   // ?wall=1: one canvas over several screens (lib/slide-wall.js)
      language: opts.language,   // interactive slides: the Back bar in the screen's language
      homeIdle: opts.homeIdle,   // QA devices-2: a linked page keeps its home slide's idle time
      keysOpened: opts.keysOpened,   // QA devices-p5-2: opened from the remote
      pageAddr: opts.pageAddr,   // QA devices-p9-1: its own address, for a srcdoc mount
    });
    default: {
      const plugin = pluginRegistry.getWidget(type);
      if (plugin) {
        try {
          const html = plugin.render(config, {
            // The player plays this widget's playlist audio itself (lib/festive-audio.js): stay silent.
            playerAudio: !!opts.playerAudio,
            escapeHtml,
            safeUrl,
            safeCss,
            safeNumber,
            now: opts.now || new Date(),
            workspaceId: opts.workspaceId || null,
            interpolate(text) {
              return slideRender.interpolateDataSources(String(text == null ? '' : text), opts.resolveData);
            },
            resolveImage: typeof opts.resolveImage === 'function' ? opts.resolveImage : () => null,
            log: (...args) => console.warn(`[plugin:${plugin.pluginId}]`, ...args),
          });
          if (typeof html === 'string' && html.length) return html;
        } catch (e) {
          console.warn('[plugins] render failed for type "%s":', type, e.message);
        }
      }
      /*
       * ⚠️ A QUIET BLANK, NOT A PAGE (QA gaps-10). This is what a screen shows when the widget's
       * type is gone, which in practice means its plugin was disabled or removed. It used to be a
       * full-screen "Unknown widget" in English on a public wall. The marker is for tests and
       * support (view source), never shown.
       */
      return UNKNOWN_WIDGET_HTML;
    }
  }
}

const UNKNOWN_WIDGET_HTML = '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="st-widget" content="unknown"></head>'
  + '<body style="margin:0;background:transparent"></body></html>';

// The widget editor's Preview is framed by the DASHBOARD, from the dashboard's own
// origin, and the dashboard keeps its session JWT in localStorage. So preview HTML is
// pinned to the isolating sandbox and never consults the org setting: otherwise anyone
// who can author a widget (workspace_editor and up) could run script in the dashboard
// origin and lift the session of whichever admin clicked Preview.
//
// The org setting exists so PLAYERS can embed origin-strict third-party sites. A player
// runs on a kiosk with a device token, which is the risk the confirmation modal
// describes; an admin's dashboard session is not.
const PREVIEW_IFRAME_SANDBOX = 'allow-scripts';

function widgetIframeSandboxForWorkspace(workspaceId) {
  if (!workspaceId) return 'allow-scripts';
  // Hosted: always isolated, whatever an org row says (a flag set before 3.2.4 is ignored). See
  // routes/workspaces.js PUT /:id/security-settings for why the opt-out is self-hosted only.
  if (!appConfig.selfHosted) return 'allow-scripts';
  try {
    const row = db.prepare(`
      SELECT COALESCE(o.widget_sandbox_isolation_disabled, 0) AS disabled
      FROM workspaces ws
      LEFT JOIN organizations o ON o.id = ws.organization_id
      WHERE ws.id = ?
    `).get(workspaceId);
    return Number(row?.disabled || 0) === 1
      ? 'allow-scripts allow-same-origin'
      : 'allow-scripts';
  } catch (_) {
    return 'allow-scripts';
  }
}

// Render widget as HTML page
router.get('/:id/render', (req, res) => {
  /*
   * The reserved paused page a suspended screen plays (lib/paused-card.js). Not a widgets row: its
   * text is one of two fixed strings chosen by the id itself, never by the query or a device lookup,
   * so it renders nothing a caller controls and says nothing about any screen. No script runs.
   */
  const pausedCard = require('../lib/paused-card');
  const paused = pausedCard.isPausedCardId(req.params.id);
  const widget = paused ? null : (db.prepare('SELECT * FROM widgets WHERE id = ?').get(req.params.id)
    || require('../lib/slide-preview').widget(req.params.id));   // a slide of a deck previewed from the editor (#1344)
  if (!widget && !paused) return res.status(404).send('Widget not found');
  // Signing (lib/content-signing.js): a screen that checks signatures asks for the page with its proof. Everybody else is
  // answered as always. First in line, so what is signed is the finished page.
  if (process.env.SIGNER_SOCKET && req.get('x-st-look') === require('../lib/content-signing').LOOK) {   // asked by ourselves, for the browser check
    const send = res.send.bind(res), host = String(req.get('x-st-look-host') || req.get('host') || '').toLowerCase();
    res.send = (body) => { if (typeof body !== 'string' || res.statusCode !== 200) return send(body); res.set({ 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' }); return send(JSON.stringify({ html: require('../lib/widget-inline').inlineOwnScripts(body, `${req.protocol}://${host}`), self: host })); };
  } else if (req.query.proof === '1' && process.env.SIGNER_SOCKET) {
    const send = res.send.bind(res);
    res.send = (body) => {
      if (typeof body !== 'string' || res.statusCode !== 200) return send(body);
      const html = require('../lib/widget-inline').inlineOwnScripts(body, `${req.protocol}://${req.get('host')}`), csp = String(res.getHeader('Content-Security-Policy') || '');
      require('../lib/content-signing').signPage(widget || { id: req.params.id, workspace_id: null }, req.query, html, csp).then((out) => {
        if (!out) return send(body);
        // security-ok(security-header-off): the answer is JSON, not a page; the page's policy travels inside the signed text and the player applies it
        res.setHeader('Cache-Control', 'no-store'); res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.removeHeader('Content-Security-Policy');
        send(JSON.stringify(out));
      }).catch(() => send(body));
      return res;
    };
  }
  if (paused) {
    const html = pausedCard.renderHtml(req.params.id);
    if (!html) return res.status(404).send('Widget not found');
    // security-ok(security-header-off): framed by the player's sandboxed iframe like every render; fixed text, CSP default-src 'none'
    res.removeHeader('X-Frame-Options');
    res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors *");
    res.set('Cache-Control', 'no-cache');
    return res.type('html').send(html);
  }
  // A weather, clock or radar widget set to follow the screen takes its place from the screen that
  // asked (?device=, sent by every player); see lib/widget-location.js.
  const widgetLocation = require('../lib/widget-location');
  const place = widgetLocation.followsScreen(widget.widget_type, JSON.parse(widget.config || '{}'))
    ? widgetLocation.screenPlace(db, req.query.device, widget.workspace_id) : null;
  const config = widgetLocation.applyPlace(widget.widget_type, JSON.parse(widget.config || '{}'), place);
  const iframeSandbox = widgetIframeSandboxForWorkspace(widget.workspace_id);
  // #790 live field patch: when the widget's org has the beta flag on, mark ds field values and
  // inject the patch agent so a field change can be applied in place instead of reloading the slide.
  let liveFieldPatch = false;
  try {
    const lfp = db.prepare(
      'SELECT COALESCE(o.live_field_patch, 0) AS v FROM organizations o JOIN workspaces w ON w.organization_id = o.id WHERE w.id = ?'
    ).get(widget.workspace_id);
    liveFieldPatch = !!(lfp && lfp.v);
  } catch (_) { liveFieldPatch = false; }
  // This page is DESIGNED to be embedded by the player, which frames it in a
  // sandboxed (allow-scripts, no allow-same-origin) iframe = a null origin. The
  // global helmet X-Frame-Options: SAMEORIGIN refuses that (null != same), so
  // widgets render blank in the web player. Drop it here; the sandbox - not
  // X-Frame-Options - is what isolates the widget (it can't read the dashboard JWT).
  res.removeHeader('X-Frame-Options');
  // #660 "Transparent background" on a playlist item: the same page, drawn see-through. Every widget
  // type below ends in its own res.send, so the page is changed here, once, on its way out.
  if (backgrounds.wantsTransparent(req.query)) {
    const send = res.send.bind(res);
    res.send = (body) => send(typeof body === 'string' && res.statusCode < 300 ? backgrounds.forceTransparent(body) : body);
  }
  /*
   * A preview behind a login proxy (forward auth in front of the host): the page's own reads of public paths
   * (news items, board data, template assets, pictures) are turned away in a sandboxed frame, so
   * the page around it fills them in (lib/frame-bridge.js). Inert on a screen. Not in a slide, which
   * has its own channel for its media (lib/slide-render.js), nor in the SSSP 1228 compat page.
   */
  if (widget.widget_type !== 'slide' && req.query.compat !== 'sssp1228') {
    const sendBridged = res.send.bind(res);
    res.send = (body) => {
      const fb = require('../lib/frame-bridge');
      const html = /html/i.test(String(res.getHeader('Content-Type') || ''));
      return sendBridged(typeof body === 'string' && html && res.statusCode < 300 && !/data-st-cid=/.test(body)
        && fb.allowsInlineScript(res.getHeader('Content-Security-Policy')) ? fb.inject(body) : body);
    };
  }
  // Caching is keyed on whether the caller pinned a revision.
  //
  // A URL carrying ?rev=<widget.updated_at> is content-addressed: those exact bytes cannot change
  // without the rev changing, so it is safe to cache hard — and it NEEDS to be, because a player
  // that loses its network must still be able to render its widgets. Offline resilience is the
  // point of the player's cache, and no-store made widgets the one thing it could never keep.
  //
  // A URL with no rev is the old shape and stays uncacheable: nothing distinguishes one render
  // from the next, so a cached copy could serve content the operator has already changed.
  if (req.query.rev && req.query.compat !== 'sssp1228') {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  } else {
    res.setHeader('Cache-Control', 'no-store');
  }
  res.setHeader('Content-Type', 'text/html');
  /*
   * ⚠️ A TEMPLATE CARRIES ITS OWN CONTENT-SECURITY-POLICY, and the `sandbox` in it is the part
   * that matters: it makes the document an opaque origin even when it is opened top-level (an
   * Android panel loads a fullscreen widget straight into its WebView, and an admin can click the
   * link). Without it an html template's code would run as this server's origin — the origin
   * whose localStorage holds the dashboard session. See lib/templates/render.js.
   */
  /*
   * An emergency feed's alert card: the feed's live alerts, rendered from text a third party wrote,
   * so it gets the same opaque-origin sandbox a template does (lib/cap/card.js escapes it all).
   */
  if (widget.widget_type === 'cap_alert') {
    const feeds = require('../lib/cap/feeds');
    const feed = config.feed_id ? db.prepare('SELECT * FROM cap_feeds WHERE id = ? AND workspace_id = ?').get(config.feed_id, widget.workspace_id) : null;
    const alerts = feed ? feeds.liveAlerts(db, feed) : [];
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; sandbox allow-scripts");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    // Rev-pinned like every widget, but private: a shared cache must not keep a cleared alert.
    if (req.query.rev) res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    return res.send(require('../lib/cap/card').renderCard(alerts, { title: feed ? feed.name : 'Emergency alert' }));
  }
  /*
   * A cloud document runs NO script (lib/cloud-docs.js): that is what lets players frame it with
   * allow-same-origin, which Google's embed needs. The CSP is the guarantee, not a convention.
   */
  if (widget.widget_type === 'cloud-doc') {
    const cd = require('../lib/cloud-docs');
    res.setHeader('Content-Security-Policy', cd.RENDER_CSP);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(cd.renderCloudDoc(config));
  }
  if (widget.widget_type === 'social' && req.query.compat === 'sssp1228') {
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    return res.send(renderLegacySocial(widget, config));
  }
  /*
   * A Grafana / Power BI / Tableau dashboard (lib/bi/widget.js). Its page carries no token — those
   * come from /bi-image.png and /bi-token at run time — and sets its own CSP naming the one host it
   * may load from.
   */
  /*
   * A social wall (lib/social/widget.js). Posts travel as JSON and are drawn with textContent; the
   * CSP keeps images and data to this server, so a screen never talks to a social network.
   */
  if (widget.widget_type === 'social') {
    // A rev-pinned page is cached for a year: it must carry no posts (lib/social/widget.js header).
    const out = require('../lib/social/widget').render(db, widget, config, { origin: `${req.protocol}://${req.get('host')}`, seed: !req.query.rev });
    res.setHeader('Content-Security-Policy', out.csp);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.query.rev) res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    return res.send(out.html);
  }
  /*
   * A weather radar (lib/radar/widget.js): our own map page, image tiles plus one CORS-open JSON
   * index, so it runs in the opaque-origin sandbox a third-party radar site does not.
   */
  if (widget.widget_type === 'radar') {
    const out = require('../lib/radar/widget').render(config, { origin: `${req.protocol}://${req.get('host')}` });
    res.setHeader('Content-Security-Policy', out.csp);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    return res.send(out.html);
  }
  if (widget.widget_type === 'bi-dashboard') {
    const out = require('../lib/bi/widget').render(db, widget, config, {
      origin: `${req.protocol}://${req.get('host')}`, iframeSandbox,
    });
    res.setHeader('Content-Security-Policy', out.csp);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.query.rev) res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    return res.send(out.html);
  }
  /*
   * A meeting-room display (lib/rooms/render.js): meeting titles typed by anyone who can send an
   * invitation, so the same opaque-origin sandbox as the alert card, plus the one connection the page
   * needs — back to this server for its room's state. Rendered with the current state so the first
   * paint is right; the page then keeps itself current.
   */
  if (widget.widget_type === 'room-display') {
    const origin = `${req.protocol}://${req.get('host')}`;
    res.setHeader('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src ${origin}; sandbox allow-scripts`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.query.rev) res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    const room = config.room_id ? db.prepare('SELECT * FROM rooms WHERE id = ? AND workspace_id = ?').get(String(config.room_id), widget.workspace_id) : null;
    const rooms = require('../lib/rooms/service');
    const { renderRoomDisplay } = require('../lib/rooms/render');
    return (room ? rooms.panelState(room) : Promise.resolve(null))
      .catch(() => null)
      .then((initial) => {
        if (req.query.compat === 'sssp1228') return res.send(renderLegacyRoomDisplay(config, initial));
        return res.send(renderRoomDisplay({ widgetId: widget.id, origin, config, initial }));
      });
  }
  /*
   * "Now serving" (lib/queue/widget.js): the page holds only the widget's look; the number comes from
   * /queue.json below. Same opaque-origin sandbox and connect-src as the room display.
   */
  if (widget.widget_type === 'queue') {
    const origin = `${req.protocol}://${req.get('host')}`;
    const qw = require('../lib/queue/widget');
    res.setHeader('Content-Security-Policy', qw.renderCsp(origin));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.query.rev) res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    // A rev-pinned copy is cached for a year, so it carries no number; an uncached one starts with it.
    let initial = null;
    if (!req.query.rev && config.queue_id) {
      const svc = require('../lib/queue/service');
      const q = db.prepare('SELECT * FROM queues WHERE id = ? AND workspace_id = ?').get(String(config.queue_id), widget.workspace_id);
      if (q) initial = svc.widgetState(svc.current(db, q));
    }
    return res.send(qw.renderQueueWidget({ widgetId: widget.id, origin, config, initial }));
  }
  /*
   * Curbside pickup (lib/curbside/widget.js): the page holds only the widget's look; the cars and the
   * location's labels come from /curbside.json below. Same sandbox and connect-src as the queue widget.
   */
  if (widget.widget_type === 'curbside') {
    const origin = `${req.protocol}://${req.get('host')}`;
    const cw = require('../lib/curbside/widget');
    res.setHeader('Content-Security-Policy', cw.renderCsp(origin));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.query.rev) res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    // A rev-pinned copy is cached for a year, so it carries no list; an uncached one starts with it.
    let initial = null;
    if (!req.query.rev && config.location_id) {
      const cs = require('../lib/curbside/service');
      const loc = db.prepare('SELECT * FROM curbside_locations WHERE id = ? AND workspace_id = ?').get(String(config.location_id), widget.workspace_id);
      if (loc) initial = cs.widgetState(db, cs.current(db, loc));
    }
    return res.send(cw.renderCurbsideWidget({ widgetId: widget.id, origin, config, initial }));
  }
  /*
   * The calendar widget (lib/calendar-widget.js, #1002): events from the widget's OWN workspace's
   * iCal sources, baked into the page (a calendar change moves the rev), drawn with textContent.
   * Anyone may send an invitation, so the same opaque-origin sandbox as the alert card and no
   * connect-src at all: the page needs nothing but itself. Private: it shows a family's or a team's
   * calendar, which a shared cache must not keep. One page for every player that plays it (ES5, and
   * the zone arrives as an offset table, so no Intl time-zone data is needed). Samsung SSSP3 does not:
   * its player plays only the widget types on its list (samsung-sssp3/app/native-bridge.js canRender),
   * and the calendar is not on it yet (docs/calendar-widget.md).
   */
  if (widget.widget_type === 'calendar') {
    const cal = require('../lib/calendar-widget');
    res.setHeader('Content-Security-Policy', cal.CSP);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.query.rev && req.query.compat !== 'sssp1228') res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    return res.send(cal.renderCalendarWidget(config, { resolveData: dataResolverFor(widget) }));
  }
  /*
   * The news widget (renderRSS): items and pictures come from this server only, and its policy says
   * so — a screen showing headlines contacts no publisher and no feed service.
   */
  if (widget.widget_type === 'rss') {
    res.setHeader('Content-Security-Policy', rssCsp(`${req.protocol}://${req.get('host')}`));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.query.compat === 'sssp1228') return legacyRssSnapshot(config).then((snapshot) => res.send(renderLegacyRSS(config, snapshot)));
    return res.send(renderRSS(config, { widgetId: widget.id }));
  }
  if (widget.widget_type === 'template') {
    const out = require('../lib/templates/widget').renderTemplateWidget(widget, {
      origin: `${req.protocol}://${req.get('host')}`,
      resolveImage: slideVideoAware(imageResolverFor(widget), widget, req.query.device),
      resolveFont: require('./fonts').fontResolverFor(widget),
      resolveData: dataResolverFor(widget),
    });
    res.setHeader('Content-Security-Policy', out.csp);
    // private, not public: a shared cache (a CDN in front of the server) must not keep serving a
    // template's old code after it is revoked. Players still cache the rev-pinned copy.
    if (req.query.rev) res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    return res.send(out.html);
  }
  if (widget.widget_type === 'webpage' && req.query.compat === 'sssp1228') {
    const origin = `${req.protocol}://${req.get('host')}`;
    const linked = legacyLinkedWidget(config.url, origin, widget.workspace_id);
    if (linked) {
      const renderOpts = { iframeSandbox, legacyDataFrame: true, origin, workspaceId: linked.widget.workspace_id };
      if (linked.widget.widget_type === 'rss') {
        return legacyRssSnapshot(linked.config).then((snapshot) => res.send(renderLegacyRSS(linked.config, snapshot)));
      }
      return Promise.resolve(renderLegacyLinkedWidget(linked, renderOpts)).then((out) => {
        if (out && typeof out === 'object') {
          // A linked template: same headers as the direct template render above.
          res.setHeader('Content-Security-Policy', out.csp);
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Referrer-Policy', 'no-referrer');
          return res.send(out.html);
        }
        if (linked.widget.widget_type === 'text' || linked.widget.widget_type === 'slide') res.setHeader('Content-Security-Policy', 'sandbox allow-scripts');   // as below
        return res.send(out);
      });
    }
  }
  if (widget.widget_type === 'weather' && req.query.compat === 'sssp1228') {
    const query = config.__place_query || config.location || 'New York';
    const lang = /^[A-Za-z]{2}$/.test(String(config.locale || '').slice(0, 2))
      ? '&lang=' + encodeURIComponent(String(config.locale).slice(0, 2).toLowerCase()) : '';
    const url = 'https://wttr.in/' + encodeURIComponent(query) + '?format=j1' + lang;
    return legacyWeatherSnapshot(url).then((snapshot) => res.send(renderWidgetHtml(widget.widget_type, config, {
      iframeSandbox, legacyDataFrame: true, weatherSnapshot: snapshot,
    })));
  }
  // A text widget is author HTML: the whole render is a null origin wherever it is opened (top-level
  // in an Android WebView, or a link someone clicks), not only when a player frames it.
  // A slide too: its text is escaped, and this is the second wall if that is ever wrong. Every player
  // that frames one already gives it exactly this sandbox, and the Android player keeps the header
  // with the page it holds for offline play (SlidePageCache cspFor).
  if (widget.widget_type === 'text' || widget.widget_type === 'slide') res.setHeader('Content-Security-Policy', 'sandbox allow-scripts');
  res.send(renderWidgetHtml(widget.widget_type, config, {
    iframeSandbox,
    playerAudio: req.query.device && /^holidaytinker-/.test(widget.widget_type) ? require('../lib/festive-audio').playerOwnsAudio(req.query.device, widget.widget_type) : false,
    // SSSP3's old WebKit does not paint nested documents reliably from the
    // panel's offline file:// cache. Its compatibility renderer is therefore
    // a static-text fallback, not author HTML flattened into the local origin.
    legacyDataFrame: req.query.compat === 'sssp1228',
    origin: `${req.protocol}://${req.get('host')}`,
    resolveImage: slideVideoAware(imageResolverFor(widget), widget, req.query.device),
    resolvePoster: posterResolverFor(widget),
    resolveFont: require('./fonts').fontResolverFor(widget),
    resolveData: dataResolverFor(widget),
    workspaceId: widget.workspace_id,
    fieldMarkers: liveFieldPatch,   // #790
    // The screen's zone, for a slide whose elements show by time or weekday (lib/slide-visibility.js).
    timezone: place && place.timezone ? place.timezone : null,
    // ...and for a slide clock or date with no zone of its own, only when the zone is known
    // (lib/widget-location.js screenPlace().timezoneKnown), so a default-UTC screen keeps its own clock.
    clockTimezone: place && place.timezone && place.timezoneKnown ? place.timezone : null,
    wall: req.query.wall === '1',
    // Interactive slides: the screen's language (Screen language setting), first of its languages.
    // QA pass 7: a menu board formats its prices in it (lib/menu-board.js numberLocale).
    language: (widget.widget_type === 'slide' || widget.widget_type === 'menu-board') ? screenLang(req.query.device, widget.workspace_id) : null,
    // ...and a page opened from one keeps the home slide's idle time (QA devices-2, lib/slide-tap.js homeIdle).
    homeIdle: widget.widget_type === 'slide' ? require('../lib/slide-tap').homeIdle(req.query) : null,
    // ...and one opened by OK on the remote rings its first target (QA devices-p5-2, keysOpened).
    keysOpened: widget.widget_type === 'slide' && require('../lib/slide-tap').keysOpened(req.query),
    // ...and every slide knows its own address, which a srcdoc mount (the Tizen slide cache) has not (QA devices-p9-1).
    pageAddr: widget.widget_type === 'slide' ? require('../lib/slide-tap').pageAddr(widget.id, req.query) : null,
  }));
});

/*
 * Data source dynamic variable resolver scoped to the widget's workspace.
 */
function dataResolverFor(widgetOrWorkspaceId) {
  const wsId = typeof widgetOrWorkspaceId === 'string' ? widgetOrWorkspaceId : (widgetOrWorkspaceId?.workspace_id || null);
  if (!wsId) return () => null;
  let dataMap = null;
  let loaded = false;
  return (slug, key) => {
    try {
      if (!loaded) {
        dataMap = require('../lib/data-sources/service').getWorkspaceDataMapSync(wsId);
        loaded = true;
      }
      const dsData = dataMap ? (dataMap[slug] || dataMap[slug.toLowerCase()]) : null;
      if (dsData && dsData[key] !== undefined && dsData[key] !== null) {
        return dsData[key];
      }
    } catch (_) {}
    return null;
  };
}

/*
 * A slide (or a slide-kind template) shown on a screen whose slide engine cannot play H.264
 * (lib/video-variants.js, kind 'webm'): its clips resolve to their ready WebM copy, the same file that
 * screen's widget_media names. Any other screen, any other widget type, a photo, or a copy not ready
 * yet: the plain resolver's answer.
 *
 * The device only has to declare the capability; it need not be in the widget's workspace. A
 * corporate-mandated or feed slide (#488) and a platform template are rendered for screens of other
 * workspaces, and their payload already names the copy (stampSlideMedia over widget_media, which
 * slideMediaFor scoped to the widget). The content itself is held to imageResolverFor's rule inside
 * slideVideoUrlFor: the widget's own workspace, or platform content for a platform template. So the
 * id in the URL can only swap a clip the page shows anyway for that clip's copy.
 */
let slideDeviceStmt = null;
function slideVideoAware(resolve, widget, deviceId) {
  if ((widget.widget_type !== 'slide' && widget.widget_type !== 'template') || !deviceId) return resolve;
  let device = null;
  try {
    slideDeviceStmt = slideDeviceStmt || db.prepare('SELECT id, workspace_id, capabilities, platform, client_type, android_version FROM devices WHERE id = ?');
    device = slideDeviceStmt.get(String(deviceId).slice(0, 64));
  } catch (_) { device = null; }
  const vv = require('../lib/video-variants');
  if (!device || !vv.wantsSlideWebm(device)) return resolve;
  const ws = widget.workspace_id || null;
  return (contentId) => vv.slideVideoUrlFor(contentId, device, ws) || resolve(contentId);
}

/*
 * Turn a slide's `content_id` into a URL, or into nothing.
 *
 * ⚠️ SCOPED TO THE WIDGET'S OWN WORKSPACE, AND THAT IS THE WHOLE JOB. The id comes out of a config
 * blob that a workspace editor authored, so it is a value a user typed — nothing stops somebody
 * pasting an id belonging to another tenant, and a resolver that simply looked up the row would
 * then embed another customer's photo in their slide and serve it from this origin. Read as: a
 * slide may only ever show media its own workspace already owns.
 *
 * A widget with no workspace is a PLATFORM TEMPLATE (see checkWidgetRead), so it is held to the
 * matching rule — platform content only — rather than being treated as unscoped.
 */
function imageResolverFor(widget) {
  return (contentId) => {
    if (!contentId) return null;
    try {
      const row = widget.workspace_id
        ? db.prepare('SELECT filepath, remote_url FROM content WHERE id = ? AND workspace_id = ?')
            .get(contentId, widget.workspace_id)
        : db.prepare('SELECT filepath, remote_url FROM content WHERE id = ? AND workspace_id IS NULL')
            .get(contentId);
      if (!row) return null;
      // remote_url content is a URL the operator supplied and the player already fetches directly;
      // an uploaded file is served from this origin. Either way the slide references, never inlines
      // — the designer's base64 habit is how one widget config in the wild reached 2.71 MB.
      if (row.remote_url) return row.remote_url;
      return row.filepath ? `/uploads/content/${encodeURIComponent(row.filepath)}` : null;
    } catch (e) {
      return null;
    }
  };
}

/*
 * A slide video's first-frame still (lib/video-poster.js), held to the same workspace rule as
 * imageResolverFor: only a video the slide's own workspace owns. Reads ready stills only; rendering
 * a page never queues an extraction (the payload builder and the upload do that).
 */
function posterResolverFor(widget) {
  return (contentId) => {
    try { return require('../lib/video-poster').posterUrlFor(contentId, widget.workspace_id || null); }
    catch (e) { return null; }
  };
}

// Public JSON feed of a directory board's entries. A directory-search page polls
// this to reflect board edits without a reload. It exposes only the same data
// already public via /render, and is CORS-open so a null-origin sandboxed widget
// iframe can read it. 404 (not empty) on a missing/wrong-type source so the
// polling page keeps its last-good data instead of blanking on a transient miss.
router.get('/:id/data.json', (req, res) => {
  const widget = db.prepare('SELECT * FROM widgets WHERE id = ?').get(req.params.id);
  if (!widget || widget.widget_type !== 'directory-board') return res.status(404).json({ error: 'Not a directory board' });
  let categories = [];
  try {
    const cfg = JSON.parse(widget.config || '{}');
    categories = Array.isArray(cfg.categories) ? cfg.categories : [];
  } catch (e) { categories = []; }
  res.removeHeader('X-Frame-Options');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  res.json({ categories });
});

/*
 * What a "Now serving" widget polls (lib/queue/widget.js): its queue's number, revision and sound
 * switch. Public and CORS-open like data.json (the widget runs in a null-origin sandboxed frame), and
 * it exposes nothing the screen does not already show: no tokens, no ticket count beyond "waiting".
 * `?rev=` that matches answers {unchanged:true}, so an idle queue costs a primary-key read.
 * A missing widget, queue or wrong type is a 404 the widget treats like any failed poll: it keeps
 * the last number it had.
 */
router.get('/:id/queue.json', (req, res) => {
  res.removeHeader('X-Frame-Options');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const widget = db.prepare('SELECT id, workspace_id, widget_type, config FROM widgets WHERE id = ?').get(req.params.id);
  if (!widget || widget.widget_type !== 'queue') return res.status(404).json({ error: 'Not a queue widget' });
  let cfg = {};
  try { cfg = JSON.parse(widget.config || '{}'); } catch { cfg = {}; }
  const svc = require('../lib/queue/service');
  let q = cfg.queue_id ? db.prepare('SELECT * FROM queues WHERE id = ? AND workspace_id = ?').get(String(cfg.queue_id), widget.workspace_id) : null;
  if (!q) return res.status(404).json({ error: 'No queue' });
  q = svc.current(db, q);
  const rev = svc.revOf(q);
  if (typeof req.query.rev === 'string' && req.query.rev === rev) return res.json({ rev, unchanged: true });
  res.json(svc.widgetState(q));
});

/*
 * What a Curbside widget polls (lib/curbside/widget.js): its location's open arrivals as order number,
 * spot and status (never the customer's note), the location's widget labels and two counters for the
 * chime. Public and CORS-open like queue.json; no tokens, no client ids. `?rev=` that matches answers
 * {unchanged:true}. A missing widget, location or wrong type is a 404 the widget treats like any
 * failed poll: it keeps the last list it had.
 */
router.get('/:id/curbside.json', (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const widget = db.prepare('SELECT id, workspace_id, widget_type, config FROM widgets WHERE id = ?').get(req.params.id);
  if (!widget || widget.widget_type !== 'curbside') return res.status(404).json({ error: 'Not a curbside widget' });
  let cfg = {};
  try { cfg = JSON.parse(widget.config || '{}'); } catch { cfg = {}; }
  const cs = require('../lib/curbside/service');
  let loc = cfg.location_id ? db.prepare('SELECT * FROM curbside_locations WHERE id = ? AND workspace_id = ?').get(String(cfg.location_id), widget.workspace_id) : null;
  if (!loc) return res.status(404).json({ error: 'No location' });
  loc = cs.current(db, loc);
  const rev = cs.revOf(loc);
  if (typeof req.query.rev === 'string' && req.query.rev === rev) return res.json({ rev, unchanged: true });
  res.json(cs.widgetState(db, loc));
});

// Latest frame-rate telemetry per widget, reported by the diag-smoothness widget running on a device.
// In-memory (diagnostic, not persisted) — a device page reads the snapshot for the widget it plays.
//
// BOUNDED, because the writer is unauthenticated (the widget runs in a null-origin sandboxed
// iframe and cannot carry a session) and the key comes from the request body. An uncapped map
// keyed on caller-supplied values is a remote memory-exhaustion path, and on this product a dead
// server means the whole fleet reconnects at once.
//
// The cap is GLOBAL rather than per-IP on purpose: signage sites egress through one NAT address,
// so a per-IP limit would punish an entire venue for one noisy panel while doing nothing about a
// distributed writer. Same reasoning as lib/ota-download-guard ("NEVER per-IP (SNAT)"). Eviction
// is least-recently-written, and a live panel rewrites its key every 2.5s, so only entries the
// dashboard would already call stale (>15s) are ever eligible.
const widgetTelemetry = require('../lib/bounded-snapshot-store').createStore({ max: 500, ttlMs: 60_000 });
widgetTelemetry.startSweep();
// Public POST from the widget: it runs in a null-origin sandboxed iframe, so this must be no-auth +
// CORS-open. The widget sends text/plain (a "simple" request → no CORS preflight); we JSON.parse it.
router.post('/:id/telemetry', express.text({ type: '*/*', limit: '16kb' }), (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  let t = {};
  try { t = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}); } catch (e) { t = {}; }
  t.receivedAt = Date.now();
  // Key by the reporting device (player passes ?device=<id>) so multiple panels don't collide;
  // fall back to a widget-scoped key for players that don't pass a device id yet.
  // 3.0: namespaced by the widget too. Keyed on the bare device id, anyone who knew a screen's id
  // could forge or read its diagnostics through ANY widget id; now they also need this widget's id.
  const key = (t.device && `d:${req.params.id}:${String(t.device).slice(0, 64)}`) || ('w:' + req.params.id);
  widgetTelemetry.set(key, t);
  // 204, not res.json(): this is fire-and-forget diagnostic data and the reporting widget ignores
  // the response entirely (routes/widgets.js renderDiagSmoothness -> fetch(...).catch()). It also
  // keeps services/activity.js activityLogger — which wraps res.json — from writing an activity_log
  // row per unauthenticated report, i.e. from letting an anonymous caller grow a DB table.
  res.status(204).end();
});
// Public GET so the dashboard device page can display the snapshot. ?device=<id> reads that panel's
// report; without it (or if that panel hasn't reported) falls back to the widget-scoped snapshot.
router.get('/:id/telemetry', (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  const dev = req.query.device ? String(req.query.device) : null;
  // Device-scoped request returns ONLY that device's report — NO widget-wide fallback, or one
  // reporting panel's data would show on every other device's page (incl. offline ones). A request
  // with no device id gets the widget-scoped snapshot (raw/debug view only).
  // get() returns null for a missing OR expired entry, so a stale snapshot is never served
  // as live even between sweeps.
  const rec = dev ? widgetTelemetry.get(`d:${req.params.id}:${dev.slice(0, 64)}`) : widgetTelemetry.get('w:' + req.params.id);
  res.json(rec || null);
});

// What a pasted cloud document link resolves to, for the editor (no side effects; the save re-checks).
router.post('/cloud-doc/check', (req, res) => {
  const cd = cloudDocConfig(req.body || {});
  if (cd.error) return res.status(400).json({ error: cd.error });
  res.json(cd.config);
});

// Preview unsaved widget from config (used by editor Preview button)
router.post('/preview', (req, res) => {
  const { widget_type, config } = req.body || {};
  if (!widget_type || typeof widget_type !== 'string') return res.status(400).json({ error: 'widget_type required' });
  if (!KNOWN_WIDGET_TYPES.has(widget_type) && !pluginRegistry.hasWidget(widget_type)) return res.status(400).json({ error: 'Unknown widget_type' });
  // Preview renders inside the DASHBOARD origin, so it never opts into same-origin —
  // see PREVIEW_IFRAME_SANDBOX.
  const resolveData = dataResolverFor(req.workspaceId);
  const resolveFont = req.workspaceId ? require('./fonts').fontResolverFor({ workspace_id: req.workspaceId }) : undefined;
  let html = renderWidgetHtml(widget_type, config || {}, {
    iframeSandbox: PREVIEW_IFRAME_SANDBOX,
    resolveData,
    resolveFont,
    origin: `${req.protocol}://${req.get('host')}`,
  });
  if (req.workspaceId) html = inlineUserContent(html, req.workspaceId);
  res.setHeader('Content-Type', 'text/html');
  // Same containment as the preview-session URL below: this is author config rendered on the
  // dashboard's origin, so if the response is ever loaded as a document it runs opaque, not as the
  // origin whose localStorage holds the session.
  if (widget_type === 'cloud-doc') res.setHeader('Content-Security-Policy', require('../lib/cloud-docs').RENDER_CSP);
  else res.setHeader('Content-Security-Policy', `sandbox ${PREVIEW_IFRAME_SANDBOX}`);
  if (widget_type !== 'slide' && widget_type !== 'cloud-doc') html = require('../lib/frame-bridge').inject(html);   // see the render route
  res.send(html);
});

// Preview sessions — ephemeral store so the preview iframe loads via src (not srcdoc)
// and bypasses the dashboard CSP that would block the widget's inline scripts.
const previewStore = new Map();
const PREVIEW_TTL = 5 * 60 * 1000;
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of previewStore) {
    if (now - entry.created > PREVIEW_TTL) previewStore.delete(key);
  }
}, 60 * 1000).unref();

router.post('/preview-session', (req, res) => {
  const { widget_type, config } = req.body || {};
  if (!widget_type || typeof widget_type !== 'string') return res.status(400).json({ error: 'widget_type required' });
  if (!KNOWN_WIDGET_TYPES.has(widget_type) && !pluginRegistry.hasWidget(widget_type)) return res.status(400).json({ error: 'Unknown widget_type' });
  const id = uuidv4();
  // Same reasoning as /preview — dashboard origin, never same-origin.
  const resolveData = dataResolverFor(req.workspaceId);
  const resolveFont = req.workspaceId ? require('./fonts').fontResolverFor({ workspace_id: req.workspaceId }) : undefined;
  const html = renderWidgetHtml(widget_type, config || {}, {
    iframeSandbox: PREVIEW_IFRAME_SANDBOX,
    resolveData,
    resolveFont,
    origin: `${req.protocol}://${req.get('host')}`,
  });
  previewStore.set(id, { html, widget_type, created: Date.now() });
  res.json({ id, url: `/api/widgets/preview-session/${id}` });
});

router.get('/preview-session/:id', (req, res) => {
  const entry = previewStore.get(req.params.id);
  if (!entry) return res.status(410).send('Preview expired');
  if (Date.now() - entry.created > PREVIEW_TTL) {
    previewStore.delete(req.params.id);
    return res.status(410).send('Preview expired');
  }
  let html = entry.html;
  if (req.workspaceId) html = inlineUserContent(html, req.workspaceId);
  res.removeHeader('X-Frame-Options');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'text/html');
  // The editor previews a cloud document with allow-same-origin (as players do); script-free by CSP.
  //
  // Every other preview gets `sandbox allow-scripts` as a HEADER, the same thing the dashboard's
  // <iframe sandbox="allow-scripts"> already applies. In the dashboard that changes nothing. It
  // matters when this URL is opened top-level: it is unauthenticated (_skipAuth) and lives on the
  // dashboard's origin, so without the header the page would run as the origin whose localStorage
  // holds the session. Raw author HTML is already isolated one level down (renderText's srcdoc
  // iframe); this keeps the wrapper, and anything a future widget type emits, opaque as well.
  if (entry.widget_type === 'cloud-doc') res.setHeader('Content-Security-Policy', require('../lib/cloud-docs').RENDER_CSP);
  else res.setHeader('Content-Security-Policy', `sandbox ${PREVIEW_IFRAME_SANDBOX}`);
  if (entry.widget_type !== 'slide' && entry.widget_type !== 'cloud-doc') html = require('../lib/frame-bridge').inject(html);   // see the render route
  res.send(html);
});

function renderClock(c, legacy = false) {
  /*
   * No zone at all (a clock that follows a screen whose zone is not known, or a preview with no
   * screen): the panel's own clock, the same as a slide clock with no zone. It used to be UTC. A
   * zone that is set but not real still goes through safeTimezone (UTC beats a blank clock).
   */
  const ownClock = c.timezone === undefined || c.timezone === null || c.timezone === '';
  const tzOpt = ownClock ? '' : `timeZone: '${safeTimezone(c.timezone)}', `;
  const legacyTable = legacy && !ownClock ? require('../lib/tz-table').tzTable(safeTimezone(c.timezone), Date.now(), 400 * 24 * 3600 * 1000) : null;
  const datePosition = clockDatePosition(c.date_position);
  const dateFirst = datePosition === 'above' || datePosition === 'left';
  const row = datePosition === 'left' || datePosition === 'right';
  const dateMargin = row
    ? (dateFirst ? 'margin-right:8px;' : 'margin-left:8px;')
    : (dateFirst ? 'margin-bottom:8px;' : 'margin-top:8px;');
  const dateHtml = c.show_date !== false ? '<div id="date"></div>' : '';
  const updateScript = legacy ? `
function update() {
  var now = new Date(), spans = ${JSON.stringify(legacyTable && legacyTable.spans || [])}, offset = spans.length ? spans[0].offset_min : -now.getTimezoneOffset(), i;
  for (i = 1; i < spans.length && now.getTime() >= spans[i].from_ms; i++) offset = spans[i].offset_min;
  var local = new Date(now.getTime() + offset * 60000), h = local.getUTCHours();
  var pad = function (n) { return ('0' + n).slice(-2); };
  var suffix = ${c.format !== '24h'} ? (h < 12 ? ' AM' : ' PM') : '';
  if (${c.format !== '24h'}) h = h % 12 || 12;
  document.getElementById('time').textContent = pad(h) + ':' + pad(local.getUTCMinutes()) + ${c.show_seconds === false ? "''" : "':' + pad(local.getUTCSeconds())"} + suffix;
  ${c.show_date !== false ? `document.getElementById('date').textContent = legacyDate(local, ${safeLocale(c.locale)}, ${JSON.stringify(['short', 'medium', 'long'].includes(c.date_format) ? c.date_format : 'long')});` : ''}
}` : `
function update() {
  const opts = fixHourCycle(${safeLocale(c.locale)}, { hour12: ${c.format !== '24h'}, ${tzOpt}hour:'2-digit', minute:'2-digit'${c.show_seconds === false ? '' : ", second:'2-digit'"} });
  document.getElementById('time').textContent = new Date().toLocaleTimeString(${safeLocale(c.locale)}, opts);
  ${c.show_date !== false ? `document.getElementById('date').textContent = new Date().toLocaleDateString(${safeLocale(c.locale)}, { ${tzOpt}${clockDateFormat(c.date_format)} });` : ''}
}`;
  return `<!DOCTYPE html><html><head><style>
  * { margin:0; padding:0; box-sizing:border-box; }
  body { background:${safeCss(c.background, 'transparent')}; display:flex; flex-direction:${row ? 'row' : 'column'}; align-items:center; justify-content:center; height:100vh; font-family:-apple-system,sans-serif; overflow:hidden; }
  #time { font-size:${clockSize(c.font_size)}px; font-weight:700; color:${safeCss(c.color, '#FFFFFF')}; white-space:nowrap; line-height:1.1; }
  #date { white-space:nowrap; }
  #date { font-size:${Math.max(8, safeNumber(c.date_font_size, Math.max(16, clockSize(c.font_size) / 3)))}px; color:${safeCss(c.date_color, safeCss(c.color, '#FFFFFF'))}; opacity:${c.date_color ? 1 : 0.7}; ${dateMargin} }
</style></head><body>
${dateFirst ? dateHtml : ''}
<div id="time"></div>
${dateFirst ? '' : dateHtml}
<script>
${FIX_HOUR_CYCLE_JS}
${CLOCK_LOCALE_JS}
function legacyDate(d, locale, format) {
  var enMonths = ['January','February','March','April','May','June','July','August','September','October','November','December'];
  var enDays = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  var arMonths = ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'];
  var arDays = ['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'];
  var ar = /^ar(?:-|$)/i.test(locale || ''), months = ar ? arMonths : enMonths, days = ar ? arDays : enDays;
  var day = d.getUTCDate(), month = d.getUTCMonth(), year = d.getUTCFullYear();
  if (format === 'short') return ar ? day + '/' + (month + 1) + '/' + String(year).slice(-2) : ('0' + (month + 1)).slice(-2) + '/' + ('0' + day).slice(-2) + '/' + String(year).slice(-2);
  if (format === 'medium') return ar ? day + ' ' + months[month] + ' ' + year : months[month].slice(0, 3) + ' ' + day + ', ' + year;
  return ar ? days[d.getUTCDay()] + '، ' + day + ' ' + months[month] + ' ' + year : days[d.getUTCDay()] + ', ' + months[month] + ' ' + day + ', ' + year;
}
${updateScript}
/*
 * Fit the zone. The font size is a fixed px value, and a clock in a small zone (12-hour time with
 * seconds in a corner strip) wrapped "AM" onto a second line that the zone then cut off. The time
 * and date stay on one line and shrink together until they fit, never growing past the size set.
 * Re-measured when the text gets wider (10:00 -> 11:00) and on resize. ES5: old player WebViews
 * (and the SSSP3 clock fall-back) write textContent too, so both paths keep the fit behaviour.
 */
var BASE_T = ${clockSize(c.font_size)}, BASE_D = ${Math.max(8, safeNumber(c.date_font_size, Math.max(16, clockSize(c.font_size) / 3)))};
var lastLen = -1;
function fit(force) {
  var t = document.getElementById('time'), d = document.getElementById('date');
  var len = t.textContent.length + (d ? d.textContent.length : 0);
  if (!force && len === lastLen) return;
  lastLen = len;
  t.style.fontSize = BASE_T + 'px'; if (d) d.style.fontSize = BASE_D + 'px';
  var W = document.documentElement.clientWidth || window.innerWidth;
  var H = document.documentElement.clientHeight || window.innerHeight;
  if (!W || !H) return;
  // The union of the time and date boxes, measured directly: a centred flex body clips overflow on
  // BOTH sides, and body.scrollWidth only counts the right-hand side, so it under-reads.
  function box() {
    var r = t.getBoundingClientRect(), x0 = r.left, x1 = r.right, y0 = r.top, y1 = r.bottom;
    if (d) { var q = d.getBoundingClientRect(); x0 = Math.min(x0, q.left); x1 = Math.max(x1, q.right); y0 = Math.min(y0, q.top); y1 = Math.max(y1, q.bottom); }
    return { w: x1 - x0, h: y1 - y0 };
  }
  var k = 1;
  for (var i = 0; i < 4; i++) {
    var b = box();
    var f = Math.min((W * 0.96) / Math.max(1, b.w), (H * 0.96) / Math.max(1, b.h));
    if (f >= 1) break;
    k = k * f;
    t.style.fontSize = (BASE_T * k) + 'px'; if (d) d.style.fontSize = (BASE_D * k) + 'px';
  }
}
function tick() { update(); fit(false); }
setInterval(tick, 1000); update(); fit(true);
window.addEventListener('resize', function () { fit(true); });
</script></body></html>`;
}

// The legacy SSSP3 renderer receives a server-side weather snapshot because its
// cached file:// runtime cannot reliably fetch third-party data. Cache that snapshot
// here: a fleet of panels requesting the same widget must not make one wttr.in request
// per render, and concurrent misses should share one bounded request.
const LEGACY_WEATHER_CACHE_MS = 5 * 60 * 1000;
const LEGACY_WEATHER_FAILURE_CACHE_MS = 30 * 1000;
const LEGACY_WEATHER_CACHE_LIMIT = 100;
const legacyWeatherCache = new Map();

async function fetchLegacyWeatherSnapshot(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return null;
    const data = await response.json();
    return data && data.current_condition && data.current_condition[0]
      ? { current_condition: [data.current_condition[0]] } : null;
  } catch (_) { return null; }
  finally { clearTimeout(timeout); }
}

function legacyWeatherSnapshot(url) {
  const now = Date.now();
  const cached = legacyWeatherCache.get(url);
  if (cached && cached.until > now) return cached.pending || Promise.resolve(cached.snapshot);
  if (!cached && legacyWeatherCache.size >= LEGACY_WEATHER_CACHE_LIMIT) {
    legacyWeatherCache.delete(legacyWeatherCache.keys().next().value);
  }
  const pending = fetchLegacyWeatherSnapshot(url).then((snapshot) => {
    legacyWeatherCache.set(url, {
      snapshot,
      until: Date.now() + (snapshot ? LEGACY_WEATHER_CACHE_MS : LEGACY_WEATHER_FAILURE_CACHE_MS),
      pending: null,
    });
    return snapshot;
  }, () => {
    legacyWeatherCache.set(url, { snapshot: null, until: Date.now() + LEGACY_WEATHER_FAILURE_CACHE_MS, pending: null });
    return null;
  });
  legacyWeatherCache.set(url, { snapshot: null, until: now + 5000, pending });
  return pending;
}

function scriptJson(value) {
  return JSON.stringify(value).replace(/[<\u2028\u2029]/g, (ch) => ({ '<': '\\u003c', '\u2028': '\\u2028', '\u2029': '\\u2029' }[ch]));
}

function renderWeather(c, snapshot, legacy = false) {
  const weatherUrl = `https://wttr.in/${encodeURIComponent(c.__place_query || c.location || 'New York')}?format=j1${/^[A-Za-z]{2}$/.test(String(c.locale || '').slice(0, 2)) ? '&lang=' + encodeURIComponent(String(c.locale).slice(0, 2).toLowerCase()) : ''}`;
  const weatherScript = legacy ? `
var weatherUrl = ${JSON.stringify(weatherUrl)};
function unavailable() { document.getElementById('desc').textContent = 'Weather unavailable'; }
function applyWeather(d) {
  var cur = d && d.current_condition && d.current_condition[0], langKey = null, k, code, icons;
  if (!cur) { unavailable(); return; }
  document.getElementById('temp').textContent = cur[${JSON.stringify(c.units === 'metric' ? 'temp_C' : 'temp_F')}] + ${JSON.stringify(c.units === 'metric' ? '°C' : '°F')};
  for (k in cur) if (Object.prototype.hasOwnProperty.call(cur, k) && k.indexOf('lang_') === 0) { langKey = k; break; }
  document.getElementById('desc').textContent = (langKey && cur[langKey] && cur[langKey][0] && cur[langKey][0].value) || (cur.weatherDesc && cur.weatherDesc[0] && cur.weatherDesc[0].value) || '';
  code = parseInt(cur.weatherCode, 10);
  icons = {113:'☀️',116:'⛅',119:'☁️',122:'☁️',143:'🌫️',176:'🌧️',200:'⛈️',227:'🌨️',260:'🌫️',263:'🌧️',266:'🌧️',293:'🌧️',296:'🌧️',299:'🌧️',302:'🌧️',305:'🌧️',308:'🌧️',311:'🌧️',314:'🌧️',317:'🌧️',320:'🌨️',323:'🌨️',326:'🌨️',329:'🌨️',332:'🌨️',335:'🌨️',338:'🌨️',350:'🌧️',353:'🌧️',356:'🌧️',359:'🌧️',362:'🌨️',365:'🌨️',368:'🌨️',371:'🌨️',374:'🌨️',377:'🌨️',386:'⛈️',389:'⛈️',392:'⛈️',395:'🌨️'};
  document.getElementById('icon').textContent = icons[code] || '🌡️';
}
function load() {
  var xhr;
  try {
    xhr = new XMLHttpRequest(); xhr.open('GET', weatherUrl, true);
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      if (xhr.status < 200 || xhr.status >= 300) { unavailable(); return; }
      try { applyWeather(JSON.parse(xhr.responseText)); } catch (ignore) { unavailable(); }
    };
    xhr.onerror = unavailable; xhr.send(null);
  } catch (ignore) { unavailable(); }
}
${snapshot ? `applyWeather(${scriptJson(snapshot)});` : 'load(); setInterval(load, 600000);'}` : `
async function load() {
  try {
    const r = await fetch(${JSON.stringify(weatherUrl)});
    const d = await r.json();
    const cur = d.current_condition[0];
    const unit = '${c.units === 'metric' ? 'temp_C' : 'temp_F'}';
    const deg = '${c.units === 'metric' ? '°C' : '°F'}';
    document.getElementById('temp').textContent = cur[unit] + deg;
    const langKey = Object.keys(cur).find((k) => k.startsWith('lang_'));
    document.getElementById('desc').textContent = (langKey && cur[langKey] && cur[langKey][0] && cur[langKey][0].value) || cur.weatherDesc[0].value;
    const code = parseInt(cur.weatherCode);
    const icons = {113:'☀️',116:'⛅',119:'☁️',122:'☁️',143:'🌫️',176:'🌧️',200:'⛈️',227:'🌨️',260:'🌫️',263:'🌧️',266:'🌧️',293:'🌧️',296:'🌧️',299:'🌧️',302:'🌧️',305:'🌧️',308:'🌧️',311:'🌧️',314:'🌧️',317:'🌧️',320:'🌨️',323:'🌨️',326:'🌨️',329:'🌨️',332:'🌨️',335:'🌨️',338:'🌨️',350:'🌧️',353:'🌧️',356:'🌧️',359:'🌧️',362:'🌨️',365:'🌨️',368:'🌨️',371:'🌨️',374:'🌨️',377:'🌨️',386:'⛈️',389:'⛈️',392:'⛈️',395:'🌨️'};
    document.getElementById('icon').textContent = icons[code] || '🌡️';
  } catch(e) { document.getElementById('desc').textContent = 'Weather unavailable'; }
}
load(); setInterval(load, 600000);`;
  return `<!DOCTYPE html><html><head><style>
  * { margin:0; padding:0; box-sizing:border-box; }
  body { background:${safeCss(c.background, 'transparent')}; display:flex; align-items:center; justify-content:center; height:100vh; font-family:-apple-system,sans-serif; color:${safeCss(c.color, '#FFF')}; }
  /*
   * #324: EVERYTHING SCALES, OR NOTHING DOES.
   *
   * Only .temp was tied to font_size; location, description and icon were pinned at 18px, 16px
   * and 64px. In a small zone the icon alone is 64px whatever the space, the content overflows,
   * and the widget gets a scrollbar - reported as "the font size does change, but nothing else".
   * No Fit setting could help, because Fit places the widget's output rather than laying it out.
   * The other three are derived from the same base size now, so one control moves all of them.
   */
  .weather { text-align:center; max-width:100%; max-height:100%; }
  .temp { font-size:${safeNumber(c.font_size, 48)}px; font-weight:700; line-height:1.1; }
  .location { font-size:${Math.max(10, Math.round(safeNumber(c.font_size, 48) * 0.34))}px; opacity:0.7; margin-top:2px; }
  .desc { font-size:${Math.max(10, Math.round(safeNumber(c.font_size, 48) * 0.30))}px; opacity:0.6; margin-top:4px; }
  .icon { font-size:${Math.max(14, Math.round(safeNumber(c.font_size, 48) * 1.2))}px; line-height:1; }
  /* A signage widget must never offer a scrollbar. If it still does not fit, it clips. */
  html, body { overflow:hidden; }
  body.horizontal .weather { display:flex; align-items:center; justify-content:center; text-align:left; }
  body.horizontal .weather > * + * { margin-left:${Math.max(6, Math.round(safeNumber(c.font_size, 48) * 0.25))}px; }
</style></head><body class="${c.layout === 'horizontal' ? 'horizontal' : ''}">
<div class="weather">
  <div class="icon" id="icon"></div>
  <div>
    <div class="temp" id="temp">--</div>
    ${c.show_location === false ? '' : `<div class="location">${escapeHtml(c.location) || 'Unknown'}</div>`}
    <div class="desc" id="desc"></div>
  </div>
</div>
<script>
${weatherScript}
</script></body></html>`;
}

/*
 * The news widget ('rss'): a scrolling ticker, or one headline at a time with its picture.
 *
 * ⚠️ THE SCREEN TALKS ONLY TO THIS SERVER. It reads its items from /api/news-feeds/items (signed
 * for this feed, lib/news-feed) and its pictures from /api/news-feeds/image — never from the
 * publisher, and never from a feed-conversion service (it used to ask api.rss2json.com, which
 * refused valid feeds and learned which feeds every screen reads).
 *
 * SEEDED, SO A SCREEN THAT RELOADS OFFLINE STILL HAS HEADLINES. When the server already holds this
 * feed, the page carries those items and shows them until a fresh answer arrives; a failed read
 * keeps whatever is on screen. Headlines are public and short-lived, so unlike a social wall
 * (lib/social/widget.js) there is no moderation that a cached copy could undo.
 *
 * Feed text is DATA: it reaches the page as JSON in a <script type="application/json"> block with
 * `<` escaped and is put on screen with textContent. ES5 on purpose: the page also runs on old
 * player WebViews (the legacy player).
 */
/*
 * The news widget's OWN MESSAGES: free text an operator types ("Elevator out of service"), shown
 * before the feed's headlines, or on their own when no feed is chosen. Each may carry `until` (epoch
 * ms): from then on it is not shown, on the server's render AND on a screen that is already playing
 * it (the page drops it on its own clock), so a temporary notice cannot outstay its welcome.
 * Text is data like a feed title: it reaches the page as JSON and goes on screen via textContent.
 */
const OWN_MESSAGES_MAX = 20;
const OWN_MESSAGE_CHARS = 300;
function ownMessages(list, { now = Date.now(), keepExpired = false } = {}) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const m of list) {
    if (out.length >= OWN_MESSAGES_MAX) break;
    if (!m || typeof m !== 'object') continue;
    const text = typeof m.text === 'string' ? m.text.replace(/\s+/g, ' ').trim().slice(0, OWN_MESSAGE_CHARS) : '';
    if (!text) continue;
    const u = Number(m.until);
    const until = Number.isFinite(u) && u > 0 ? Math.round(u) : null;
    if (until && until <= now && !keepExpired) continue;
    out.push({ text, until });
  }
  return out;
}

// A calendar widget (lib/calendar-widget.js) is stored as cleaned: only slugs, colours and settings.
function cleanCalendarConfig(type, config) {
  if (type !== 'calendar' || !config || typeof config !== 'object' || Array.isArray(config)) return config;
  return require('../lib/calendar-widget').normalizeConfig(config);
}

// Saved as cleaned (expired ones kept, so the editor can show them as expired).
function cleanRssConfig(type, config) {
  if (type !== 'rss' || !config || typeof config !== 'object' || Array.isArray(config) || config.messages === undefined) return config;
  return { ...config, messages: ownMessages(config.messages, { keepExpired: true }) };
}

function rssConfig(c) {
  const feedUrl = typeof c.feed_url === 'string' ? c.feed_url.trim().slice(0, 2000) : '';
  return {
    feedUrl,
    mode: c.feed_mode === 'page' ? 'page' : 'feed',
    layout: c.layout === 'headlines' ? 'headlines' : 'ticker',
    maxItems: Math.max(1, Math.min(50, Math.round(safeNumber(c.max_items, 10)) || 10)),
    scrollSpeedSec: Math.max(1, Math.min(600, safeNumber(c.scroll_speed, 30))),
    intervalSec: Math.max(3, Math.min(300, Math.round(safeNumber(c.interval_sec, 10)) || 10)),
    showImages: c.show_images !== false,
    fontSize: Math.max(8, Math.min(400, safeNumber(c.font_size, 24))),
    messages: ownMessages(c.messages),
  };
}

const jsonForScript = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
  .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

// The page's own policy (set by /render): scripts inline, data and pictures from this server only.
function rssCsp(origin) {
  const o = origin || "'self'";
  return `default-src 'none'; img-src ${o} data:; connect-src ${o}; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; sandbox allow-scripts`;
}

function legacyRssSnapshot(c) {
  const r = rssConfig(c || {});
  if (!r.feedUrl) return Promise.resolve(null);
  const news = require('../lib/news-feed');
  return Promise.race([
    news.getFeed(r.feedUrl, r.mode),
    new Promise((resolve) => setTimeout(() => resolve(null), 5000)),
  ]).catch(() => null);
}

function renderRSS(c, opts = {}) {
  const news = require('../lib/news-feed');
  const r = rssConfig(c || {});
  // Pictures: on by default for the headlines look; the ticker shows small ones beside each headline
  // only when asked (show_images: true), so tickers saved before 3.0 stay text-only.
  const images = r.layout === 'headlines' ? r.showImages : c && c.show_images === true;
  // Relative: the page is served by this server, and a moved server must not leave cached pages
  // pointing at the old address. The embedded renderer sets a <base>, so it resolves there too.
  // GHSA-rvxj 13.1: a saved widget's public /render page names the widget, never the feed (whose
  // query string can carry a key): the items handler looks the feed up server-side. The feed form is
  // still checked first, so an address the server would refuse gives no URL either way.
  const feedItemsUrl = r.feedUrl ? news.itemsPath(r.feedUrl, r.mode) : '';
  const itemsUrl = feedItemsUrl && opts.widgetId ? news.widgetItemsPath(opts.widgetId) : feedItemsUrl;
  const seedData = itemsUrl && opts.seed !== false ? news.peek(r.feedUrl, r.mode) : null;
  const seed = seedData ? news.screenPayload(seedData, { max: r.maxItems, images }) : null;
  const cfg = {
    url: itemsUrl ? `${itemsUrl}&n=${r.maxItems}` : '',
    layout: r.layout, speed: r.scrollSpeedSec, interval: r.intervalSec * 1000, images, font: r.fontSize,
    seed: seed ? seed.items : null,
    own: r.messages.map((m) => ({ t: m.text, u: m.until })),
  };
  const fg = safeCss(c.color, '#FFF');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  * { margin:0; padding:0; box-sizing:border-box; }
  body { background:${safeCss(c.background, 'transparent')}; color:${fg}; height:100vh; overflow:hidden; font-family:-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif; }
  .ticker { display:flex; align-items:center; height:100%; white-space:nowrap; position:relative; will-change:transform; }
  .ticker .set { display:flex; align-items:center; flex:none; }
  .item { display:inline-block; padding:0 40px; font-size:${r.fontSize}px; color:${fg}; }
  .item .title { font-weight:600; }
  #root { position:relative; height:100%; }
  .item .tp { display:inline-block; vertical-align:middle; margin-right:14px; border-radius:4px; background:#111 center/cover no-repeat; }
  .item.sep { padding:0 20px; opacity:0.3; }
  .msg { display:flex; align-items:center; justify-content:center; height:100%; font-size:${r.fontSize}px; opacity:.7; }
  .hl { position:absolute; top:0; right:0; bottom:0; left:0; display:flex; align-items:stretch; opacity:0; transition:opacity .8s ease; }
  /* Chrome 53 CSS only (legacy players): no inset, no min()/max(), no flex gap. */
  .hl.on { opacity:1; }
  .hl .pic { flex:0 0 45%; background:#111 center/cover no-repeat; }
  .hl .txt { flex:1; display:flex; flex-direction:column; justify-content:center; padding:5vmin; min-width:0; }
  .hl .t { font-size:${Math.round(r.fontSize * 2)}px; font-weight:700; line-height:1.2; overflow:hidden; display:-webkit-box; -webkit-line-clamp:4; -webkit-box-orient:vertical; }
  .hl .s { margin-top:2.5vmin; font-size:${Math.round(r.fontSize * 1.1)}px; line-height:1.35; opacity:.8; overflow:hidden; display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; }
  .hl .w { margin-top:2.5vmin; font-size:${Math.round(r.fontSize * 0.8)}px; opacity:.6; }
  @media (orientation: portrait) { .hl { flex-direction:column; } .hl .pic { flex:0 0 45%; } }
</style></head><body>
<div id="root"><div class="msg">Loading feed...</div></div>
<script type="application/json" id="cfg">${jsonForScript(cfg)}</script>
<script>
${SCREEN_LOCALE_JS}
(function () {
  var cfg = JSON.parse(document.getElementById('cfg').textContent);
  var root = document.getElementById('root');
  var items = cfg.seed;
  var screenLoc = screenLocale();   // lib/screen-locale.js: never the engine default
  var own = cfg.own || [];
  var shown = [], ownShown = 0;
  var anim = null, rot = null, idx = 0;
  // Own messages still in date, on this screen's clock (an expired one drops off without a reload).
  function liveOwn() {
    var now = Date.now(), out = [];
    for (var i = 0; i < own.length; i++) if (!own[i].u || own[i].u > now) out.push({ title: own[i].t });
    return out;
  }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }
  function message(text) { stop(); root.innerHTML = ''; root.appendChild(el('div', 'msg', text)); }
  function stop() { if (anim) { try { anim.cancel(); } catch (e) {} anim = null; } if (rot) { clearInterval(rot); rot = null; } }

  /* Ticker. scroll_speed calibrates a constant px/sec (one viewport width per scroll_speed seconds),
     and the duration is derived from the strip's real width, so a long feed takes proportionally
     longer instead of being dragged past too fast to read. */
  /*
   * A seamless loop. One SET of the items is repeated until the copies cover the screen, and the strip
   * moves left by exactly one set's width per loop: at the restart the next copy sits where the first
   * one began, so the jump is invisible. (Scrolling one set in from the right edge and all the way off
   * the left left the screen black between loops, for seconds with a short message.) Same speed as
   * before: cfg.speed is the seconds a point takes to cross the screen.
   */
  function ticker() {
    stop();
    root.innerHTML = '';
    var strip = el('div', 'ticker');
    var first = el('div', 'set');
    for (var i = 0; i < shown.length; i++) {
      var it = el('div', 'item');
      if (cfg.images && shown[i].image) {
        var tp = el('span', 'tp'); var th = Math.round(cfg.font * 1.7);
        tp.style.height = th + 'px'; tp.style.width = Math.round(th * 16 / 9) + 'px';
        tp.style.backgroundImage = 'url("' + String(shown[i].image).replace(/["\\\\\\n]/g, '') + '")';
        it.appendChild(tp);
      }
      it.appendChild(el('span', 'title', shown[i].title)); first.appendChild(it);
      first.appendChild(el('div', 'item sep', '\\u2022'));
    }
    strip.appendChild(first);
    root.appendChild(strip);
    var vw = window.innerWidth, w = first.offsetWidth || first.scrollWidth;
    if (!w) return;
    var copies = Math.min(50, Math.ceil(vw / w) + 1);
    for (var c = 1; c < copies; c++) strip.appendChild(first.cloneNode(true));
    var ms = Math.max(1000, (w / (vw / cfg.speed)) * 1000);
    if (strip.animate) {
      anim = strip.animate([{ transform: 'translateX(0px)' }, { transform: 'translateX(-' + w + 'px)' }], { duration: ms, iterations: Infinity, easing: 'linear' });
    } else {
      var st = document.createElement('style');
      st.textContent = '@keyframes stt{from{transform:translateX(0px)}to{transform:translateX(-' + w + 'px)}}';
      root.appendChild(st);
      strip.style.animation = 'stt ' + (ms / 1000) + 's linear infinite';
    }
  }

  /* Headlines: one story at a time, its picture beside (or above, in portrait) the words. */
  function when(iso) {
    if (!iso) return '';
    var d = new Date(iso); if (isNaN(d.getTime())) return '';
    var mins = Math.round((Date.now() - d.getTime()) / 60000);
    if (mins < 60 && mins >= 0) return mins <= 1 ? 'just now' : mins + ' min ago';
    try { return d.toLocaleString(screenLoc, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch (e) { return d.toDateString(); }
  }
  function headlines() {
    stop();
    root.innerHTML = '';
    var cards = [];
    for (var i = 0; i < shown.length; i++) {
      var c = el('div', 'hl');
      if (cfg.images && shown[i].image) { var p = el('div', 'pic'); p.style.backgroundImage = 'url("' + String(shown[i].image).replace(/["\\\\\\n]/g, '') + '")'; c.appendChild(p); }
      var tx = el('div', 'txt');
      tx.appendChild(el('div', 't', shown[i].title));
      if (shown[i].summary) tx.appendChild(el('div', 's', shown[i].summary));
      var w = when(shown[i].published); if (w) tx.appendChild(el('div', 'w', w));
      c.appendChild(tx); root.appendChild(c); cards.push(c);
    }
    idx = idx % cards.length;
    cards[idx].className = 'hl on';
    if (cards.length > 1) rot = setInterval(function () {
      cards[idx].className = 'hl'; idx = (idx + 1) % cards.length; cards[idx].className = 'hl on';
    }, cfg.interval);
  }

  function draw() {
    var mine = liveOwn();
    ownShown = mine.length;
    shown = mine.concat(items || []);
    if (!shown.length) { message(!cfg.url ? 'No feed chosen' : items ? 'No items' : 'Feed unavailable'); return; }
    if (cfg.layout === 'headlines') headlines(); else ticker();
  }
  function load() {
    // No feed: own messages only. Draw once; redrawing every 5 minutes restarted the scroll mid-message.
    if (!cfg.url) { if (!items) { items = []; draw(); } return; }
    var x = new XMLHttpRequest();
    var done = false;
    function keep() { if (done) return; done = true; if (!items) draw(); }
    try {
      x.open('GET', cfg.url, true);
      x.timeout = 30000;
      x.onload = function () {
        if (x.status === 200) {
          try {
            var d = JSON.parse(x.responseText);
            if (d && d.items && d.items.length !== undefined) { done = true; items = d.items; draw(); return; }
          } catch (e) {}
        }
        keep();   // an error keeps what is on screen
      };
      x.onerror = keep; x.ontimeout = keep;
      x.send();
    } catch (e) { keep(); }
  }
  if (items || own.length) draw();
  window.addEventListener('resize', function () { if (shown.length && cfg.layout !== 'headlines') ticker(); });
  load();
  setInterval(load, 300000);
  // Redraw only when an own message has just expired (a redraw restarts the scroll).
  if (own.length) setInterval(function () { if (liveOwn().length !== ownShown) draw(); }, 15000);
})();
</script></body></html>`;
}

/*
 * Feed fetches in hand-written and designer HTML, pointed at this server (lib/news-feed).
 *
 *   https://api.rss2json.com/v1/api.json?rss_url=<feed>   what the designer's ticker wrote until 3.0;
 *                                                         every saved one now reads through this server
 *   /api/news-feeds/items?m=<mode>&u=<feed>               what it writes now, unsigned: the signature is
 *                                                         added here, at render, so the page can read it
 *
 * The response keeps rss2json's `items[].title` shape, so the old inline scripts work unchanged.
 * Anyone who can author a text widget can already build a news widget for any feed, so signing a
 * feed found in their HTML grants nothing new; the read is still SSRF-guarded and cached.
 */
function rewriteFeedFetches(html) {
  if (!/rss2json|\/api\/news-feeds\/items/i.test(html)) return html;
  const news = require('../lib/news-feed');
  const signed = (enc, mode) => {
    let url = '';
    try { url = decodeURIComponent(enc); } catch (_) { url = ''; }
    // An unreadable address still must not reach rss2json: an unsigned path answers 403 with no items.
    return news.itemsPath(url, mode) || '/api/news-feeds/items?m=feed&u=&s=';
  };
  return html
    .replace(/https?:\/\/api\.rss2json\.com\/v1\/api\.json\?rss_url=([^'"\s<>&)`]*)(?:&[^'"\s<>)`]*)?/gi, (m, enc) => signed(enc, 'feed'))
    .replace(/\/api\/news-feeds\/items\?m=(feed|page)&u=([^'"\s<>&)`]*)(?:&s=[A-Za-z0-9_-]*)?/g, (m, mode, enc) => signed(enc, mode));
}

const LEGACY_TEXT_BLOCKS = new Set(['address', 'article', 'blockquote', 'br', 'div', 'dl', 'dt', 'dd', 'fieldset', 'figcaption', 'figure', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'tr', 'ul']);
const LEGACY_TEXT_IGNORED = new Set(['script', 'style', 'iframe', 'object', 'embed', 'form', 'svg', 'math', 'template', 'noscript']);

function legacyPlainText(value) {
  const chunks = [];
  let ignoredDepth = 0;
  const breakLine = () => {
    if (chunks.length && chunks[chunks.length - 1] !== '\n') chunks.push('\n');
  };
  const parser = new HtmlParser({
    onopentag(name) {
      const tag = String(name || '').toLowerCase();
      if (ignoredDepth) { ignoredDepth++; return; }
      if (LEGACY_TEXT_IGNORED.has(tag)) { ignoredDepth = 1; return; }
      if (tag === 'br' || LEGACY_TEXT_BLOCKS.has(tag)) breakLine();
    },
    onclosetag(name) {
      const tag = String(name || '').toLowerCase();
      if (ignoredDepth) { ignoredDepth--; return; }
      if (LEGACY_TEXT_BLOCKS.has(tag)) breakLine();
    },
    ontext(text) {
      if (!ignoredDepth) chunks.push(text);
    },
  }, { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true, recognizeSelfClosing: true });
  try {
    parser.write(String(value == null ? '' : value));
    parser.end();
  } catch (_) {
    return '';
  }
  return chunks.join('').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// A text widget's HTML is the author's own markup, framed by srcdoc, and a srcdoc frame with
// allow-same-origin INHERITS the parent's origin: this server's. So it is always 'allow-scripts',
// whatever the org's isolation setting; that setting exists for third-party sites (webpage widgets),
// which keep their own origin. The /render response adds a CSP sandbox on top.
function renderText(c, _iframeSandbox = 'allow-scripts', legacyDataFrame = false) {
  let html = rewriteFeedFetches(c.html ? String(c.html) : '<p style="color:white;padding:20px">Empty text widget</p>');

  // LEGACY DESIGNER RESCUE — deliberately narrow.
  //
  // The Content Designer used to publish absolute font sizes as fontSize*10.8 px; today it emits
  // cqw (see designer.js). Converting px/108 back to vw restores the author's intended size and
  // makes those old widgets scale to any screen.
  //
  // It must NOT touch hand-authored HTML. This regex used to run over EVERY text widget, so
  // someone writing `font-size:16px` in the Text/HTML editor got 0.15vw — 2.8px on a 1080p
  // screen, and smaller still on anything narrower. Their text was not clipped or hidden; it was
  // rendered too small to read, in the one widget whose whole purpose is hand-written HTML.
  //
  // Designer output is identified by its absolutely-positioned elements, the same signal the
  // dashboard uses to decide whether a text widget can be reopened in the designer. Hand-written
  // markup keeps its px exactly as typed.
  const isDesignerAuthored = /position:\s*absolute;\s*left:/.test(html);
  if (isDesignerAuthored) {
    html = html.replace(/font-size:\s*([\d.]+)px/g, (match, px) => {
      return `font-size:${(parseFloat(px) / 108).toFixed(2)}vw`;
    });
  }

  // What to do when the text is taller than the screen. It used to be clipped in silence: the
  // document was overflow:hidden with no scrollbar and nothing to scroll it, so on a display
  // shorter than the content the bottom simply vanished — reported as "text goes to bottom and
  // disappears. It dont fit."
  //
  //   fit    (default) shrink until it fits. A no-op when the content already fits, so this
  //          rescues widgets that are currently losing text without altering ones that are fine.
  //   scroll pan through it on a loop, with a pause at each end. For content that is genuinely
  //          longer than a screen, where shrinking it would make it unreadable.
  //   clip   the old behaviour, kept because a designer-positioned layout may deliberately run
  //          past the edge and must not be rescaled underneath the author.
  const overflowMode = ['fit', 'scroll', 'clip'].includes(c.overflow) ? c.overflow : 'fit';

  // Runs inside the sandboxed iframe (allow-scripts, null origin). Measures after layout, after
  // web fonts settle, and on resize — a rotation or a resized zone changes the answer, and fonts
  // loading late is the classic cause of a fit that was computed against the wrong height.
  const fitScript = overflowMode === 'clip' ? '' : `<script>
  (function () {
    var mode = ${JSON.stringify(overflowMode)};
    var wrap = document.getElementById('st-wrap');
    if (!wrap) return;
    var anim = null;
    function apply() {
      // Reset before measuring, or we measure the previous transform's result.
      wrap.style.transform = '';
      if (anim) { anim.cancel(); anim = null; }
      var avail = document.documentElement.clientHeight;
      var need = wrap.scrollHeight;
      if (!avail || !need || need <= avail + 1) return;   // already fits: leave it alone
      if (mode === 'fit') {
        var k = avail / need;
        wrap.style.transformOrigin = 'top center';
        wrap.style.transform = 'scale(' + k + ')';
        return;
      }
      // scroll: hold, pan the overflow, hold, return. Speed is distance-based so a long
      // document is not unreadably fast and a short one is not tediously slow.
      var over = need - avail;
      var panMs = Math.max(4000, (over / 40) * 1000);
      var holdMs = 2000;
      var total = panMs * 2 + holdMs * 2;
      var p1 = holdMs / total, p2 = (holdMs + panMs) / total, p3 = (holdMs * 2 + panMs) / total;
      anim = wrap.animate(
        [
          { transform: 'translateY(0)', offset: 0 },
          { transform: 'translateY(0)', offset: p1 },
          { transform: 'translateY(' + (-over) + 'px)', offset: p2 },
          { transform: 'translateY(' + (-over) + 'px)', offset: p3 },
          { transform: 'translateY(0)', offset: 1 },
        ],
        { duration: total, iterations: Infinity, easing: 'linear' }
      );
    }
    addEventListener('resize', apply);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(apply).catch(function(){});
    // Late images change the height too; rAF lets first layout finish before measuring.
    addEventListener('load', function () { requestAnimationFrame(apply); });
    requestAnimationFrame(apply);
  })();
  </script>`;

  // Security: c.html / c.css are intentionally raw user-authored content, but the
  // render is public and same-origin with the dashboard - injected <script> could
  // otherwise read the dashboard's localStorage JWT. Render the user content inside
  // a sandboxed iframe with NO allow-same-origin: scripts still run (so legit
  // widget markup works) but in a null origin that can't touch the app's storage.
  const inner = `<!DOCTYPE html><html><head><style>
  * { margin:0; padding:0; box-sizing:border-box; }
  html, body { width:100vw; height:100vh; overflow:hidden; }
  /* The wrapper is what gets scaled or panned. It must be allowed to exceed the viewport,
     otherwise there is nothing to measure and nothing to move. */
  #st-wrap { width:100%; min-height:100%; will-change:transform; }
  ${c.css || ''}
</style></head><body><div id="st-wrap">${html}</div>${fitScript}</body></html>`;
  // The frame bridge in the markup's own frame too (lib/frame-bridge.js): its reads of public paths
  // (an old inline newsfeed script) are what a login proxy turns away; the widget page relays them.
  const innerBridged = require('../lib/frame-bridge').inject(inner);
  if (legacyDataFrame) {
    // The DB48E paints neither srcdoc, a data: frame, nor a document-written
    // sandbox when the wrapper itself is a cached file:// page. Its fallback is
    // therefore text only. Parse untrusted author HTML with a real HTML parser;
    // never try to make it safe by filtering tags. The parser decodes entities,
    // discards active/raw-text elements wholesale, and this wrapper escapes every
    // remaining character before it enters the document.
    const plain = legacyPlainText(c.html);
    const staticText = escapeHtml(plain).replace(/\n/g, '<br>');
    return `<!DOCTYPE html><html><head><style>
  * { margin:0; padding:0; }
  html, body { width:100vw; height:100vh; overflow:hidden; background:${safeCss(c.background, 'transparent')}; }
  body { display:flex; align-items:center; justify-content:center; color:#fff; font:32px Arial,sans-serif; text-align:center; }
  #st-legacy-text { width:100%; max-height:100%; overflow:hidden; overflow-wrap:break-word; }
</style></head><body><div id="st-legacy-text">${staticText}</div></body></html>`;
  }
  return `<!DOCTYPE html><html><head><style>
  * { margin:0; padding:0; }
  html, body { width:100vw; height:100vh; overflow:hidden; background:${safeCss(c.background, 'transparent')}; }
  iframe { width:100%; height:100%; border:0; display:block; }
</style></head><body><iframe sandbox="allow-scripts" srcdoc="${escapeHtml(innerBridged)}" data-st-bridge></iframe></body></html>`;
}

function renderWebpage(c, iframeSandbox = 'allow-scripts', origin, legacy = false) {
  const zoom = (c.zoom || 100) / 100;
  const invZoom = 100 / (c.zoom || 100) * 100;
  const kioskPath = typeof c.url === 'string' && /^\/api\/kiosk\/[a-f0-9-]+\/render(?:\?|$)/i.test(c.url);
  let url = kioskPath ? c.url : safeUrl(c.url);
  // Older kiosk assignments saved the dashboard's absolute origin. When the dashboard was
  // opened at localhost, that origin points at the display itself. Kiosk renders are served by
  // this widget's origin, so only rewrite that known-bad generated URL.
  try {
    const parsed = new URL(url);
    if (['localhost', '127.0.0.1', '::1'].includes(parsed.hostname) &&
        /^\/api\/kiosk\/[a-f0-9-]+\/render$/i.test(parsed.pathname)) {
      const path = parsed.pathname + parsed.search;
      url = origin ? new URL(path, origin).toString() : path;
    }
  } catch (_) { /* safeUrl already reduced invalid input to about:blank */ }
  // A webpage widget can legitimately frame one of our own widget render URLs.
  // On the DB48E that inner page must choose its legacy renderer too; third-party
  // URLs are deliberately left untouched.
  if (legacy && origin) {
    try {
      const target = new URL(url, origin);
      const ours = new URL(origin);
      if (target.origin === ours.origin && /^\/api\/widgets\/[a-f0-9-]+\/render$/i.test(target.pathname)) {
        target.searchParams.set('compat', 'sssp1228');
        url = target.toString();
      }
    } catch (_) { /* retain the validated URL */ }
  }
  return `<!DOCTYPE html><html><head><style>
  * { margin:0; } body { height:100vh; overflow:hidden; }
  iframe { width:${invZoom}%; height:${invZoom}%; border:0; transform:scale(${zoom}); transform-origin:0 0; }
</style></head><body>
<iframe src="${escapeHtml(url)}" sandbox="${escapeHtml(iframeSandbox)}"></iframe>
${c.refresh_interval > 0 ? `<script>setInterval(()=>document.querySelector('iframe').src=document.querySelector('iframe').src,${c.refresh_interval * 1000});</script>` : ''}
</body></html>`;
}

// Directory Board — lobby tenant directory with scrolling content, header/footer,
// rotating background images, and anti-burn-in motion (pixel shift, bg pulse).
// All user-supplied strings are rendered via textContent in-browser, not inlined
// into HTML, so no server-side HTML escaping is needed for entries/categories.
function renderDirectoryBoard(c) {
  const configJson = JSON.stringify(c || {}).replace(/</g, '\\u003c');
  return `<!DOCTYPE html><html lang="en"><head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Directory</title>
<style>
  * { margin:0; padding:0; box-sizing:border-box; }
  html, body { width:100%; height:100%; overflow:hidden; }
  body {
    font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;
    color:#fff;
    background:#1a1a2e;
    animation: bg-pulse 60s ease-in-out infinite;
  }
  body.light { color:#1a1a2e; background:#f5f5f5; animation: bg-pulse-light 60s ease-in-out infinite; }
  @keyframes bg-pulse { 0%,100% { background:#1a1a2e; } 50% { background:#1b1b30; } }
  @keyframes bg-pulse-light { 0%,100% { background:#f5f5f5; } 50% { background:#ededf0; } }

  .page { position:fixed; top:0; right:0; bottom:0; left:0; overflow:hidden; transition: transform 1.5s ease; will-change: transform; }

  .bg-layer { position:absolute; top:0; right:0; bottom:0; left:0; z-index:0; }
  .bg-img { position:absolute; top:0; right:0; bottom:0; left:0; width:100%; height:100%; object-fit:cover; opacity:0; transition: opacity 2s ease-in-out; }
  .bg-img.active { opacity:0.30; }

  .header {
    position:absolute; top:0; left:0; right:0; z-index:2;
    padding:32px 48px 24px; text-align:center;
    background: linear-gradient(to bottom, rgba(0,0,0,0.55), rgba(0,0,0,0));
  }
  body.light .header { background: linear-gradient(to bottom, rgba(255,255,255,0.75), rgba(255,255,255,0)); }
  .header img.logo { max-height:160px; max-width:440px; object-fit:contain; margin-bottom:16px; }
  .header h1 { font-size:72px; font-weight:600; letter-spacing:0.02em; }

  .footer {
    position:absolute; bottom:0; left:0; right:0; z-index:2;
    padding:22px 48px; text-align:center;
    background: linear-gradient(to top, rgba(0,0,0,0.65), rgba(0,0,0,0));
    font-size:28px; color:#fff; line-height:1.3;
  }
  body.light .footer { color:#1a1a2e; background: linear-gradient(to top, rgba(255,255,255,0.85), rgba(255,255,255,0)); }

  .scroller {
    position:absolute; left:0; right:0; z-index:1;
    overflow:hidden;
    mask-image: linear-gradient(to bottom, transparent 0, #000 40px, #000 calc(100% - 40px), transparent 100%);
    -webkit-mask-image: linear-gradient(to bottom, transparent 0, #000 40px, #000 calc(100% - 40px), transparent 100%);
  }
  .track { position:absolute; top:0; left:0; right:0; }

  .category { padding:36px 0 16px; }
  .category h2 {
    text-align:center;
    font-size:52px;
    font-weight:500;
    letter-spacing:0.08em;
    text-transform:uppercase;
    opacity:0.9;
    padding-bottom:14px;
    border-bottom: 1px solid rgba(255,255,255,0.15);
    margin-bottom:22px;
  }
  body.light .category h2 { border-bottom-color: rgba(0,0,0,0.12); }

  /* grid-gap is deliberate: display:grid is itself Chromium 57, so on a Chrome 53 panel this
     element is an inert block and the gap can never apply. Removing it only cost modern
     multi-column boards their 36px gutter. See the row-gap note below. */
  .entries { display:grid; gap:14px 36px; }
  .entries[data-cols="auto"] { grid-template-columns: repeat(auto-fit, minmax(440px, 1fr)); }
  .entries[data-cols="1"] { grid-template-columns: 1fr; }
  .entries[data-cols="2"] { grid-template-columns: repeat(2, 1fr); }
  .entries[data-cols="3"] { grid-template-columns: repeat(3, 1fr); }
  .entries[data-cols="4"] { grid-template-columns: repeat(4, 1fr); }

  /* Row gap for engines with no grid support, where .entries lays out as a plain block.
     @supports is Chromium 28, so a real grid engine zeroes this and uses the gap above rather
     than double-spacing rows and trailing a margin after the last one. */
  .entry { font-size:38px; line-height:1.35; color:#fff; display:flex; align-items:baseline; margin-bottom:14px; }
  @supports (display:grid) { .entry { margin-bottom:0; } }
  .entry .id { font-weight:600; min-width:3.5em; flex-shrink:0; margin-right:14px; }
  .entry .text { display:flex; flex-direction:column; flex:1; min-width:0; }
  .entry .nm { font-weight:400; }
  .entry .sub { font-size:0.55em; opacity:0.65; margin-top:4px; line-height:1.3; font-weight:400; }
  .entry.available { color:#00ff00; }
  .entry.available .id { color:#00ff00; }
  body.light .entry { color:#1a1a2e; }
  body.light .entry.available, body.light .entry.available .id { color:#059669; }

  @media (max-width: 1280px) {
    .header h1 { font-size:54px; }
    .header img.logo { max-height:120px; }
    .category h2 { font-size:40px; }
    .entry { font-size:28px; }
    .footer { font-size:22px; padding:16px 32px; }
    .entries[data-cols="auto"] { grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); }
  }
</style>
</head>
<body>
  <div class="page" id="page">
    <div class="bg-layer" id="bgLayer"></div>
    <header class="header" id="header"></header>
    <div class="scroller" id="scroller">
    </div>
    <footer class="footer" id="footer"></footer>
  </div>

<script>
(function(){
  var cfg = ${configJson};
  var SPEEDS = { slow: 20, medium: 45, fast: 75 };

  if (cfg.theme === 'light') document.body.classList.add('light');
  var GAP_PX = 120; // blank space between the end of the directory and where it repeats (loop seam)
  var MIN_SCROLL_PX_SEC = 5; // anti-burn-in minimum when content fits
  var REFRESH_MS = 60000;    // poll data.json this often; re-render ONLY when entries changed

  // ----- header -----
  var header = document.getElementById('header');
  function safeImgUrl(u) {
    return typeof u === 'string' && (u.indexOf('/') === 0 || /^https?:\\/\\//.test(u) || /^data:image\\//.test(u)) ? u : '';
  }
  var logoSrc = safeImgUrl(cfg.logo_url);
  if (logoSrc) {
    var img = document.createElement('img');
    img.className = 'logo';
    img.src = logoSrc;
    img.alt = '';
    header.appendChild(img);
  }
  // A logo replaces the title text — showing both stacks the wordmark over the name.
  if (cfg.title && !logoSrc) {
    var h1 = document.createElement('h1');
    h1.textContent = cfg.title;
    header.appendChild(h1);
  }

  // ----- footer -----
  var footer = document.getElementById('footer');
  footer.textContent = cfg.footer_text || '';

  // ----- background images crossfade -----
  var bgLayer = document.getElementById('bgLayer');
  var bgs = Array.isArray(cfg.background_images) ? cfg.background_images.map(safeImgUrl).filter(Boolean) : [];
  var bgEls = [];
  bgs.forEach(function(url){
    var el = document.createElement('img');
    el.className = 'bg-img';
    el.src = url;
    el.alt = '';
    bgLayer.appendChild(el);
    bgEls.push(el);
  });
  if (bgEls.length > 0) {
    bgEls[0].classList.add('active');
    if (bgEls.length > 1) {
      var idx = 0;
      setInterval(function(){
        bgEls[idx].classList.remove('active');
        idx = (idx + 1) % bgEls.length;
        bgEls[idx].classList.add('active');
      }, 15000);
    }
  }

  // ----- layout the scroller between header and footer -----
  var scroller = document.getElementById('scroller');
  function layoutScroller() {
    var headerH = header.getBoundingClientRect().height;
    var footerH = footer.getBoundingClientRect().height;
    scroller.style.top = headerH + 'px';
    scroller.style.bottom = footerH + 'px';
  }
  layoutScroller();
  window.addEventListener('resize', layoutScroller);

  // ----- build directory content -----
  var cols = cfg.columns || 'auto';
  if (['auto','1','2','3','4'].indexOf(String(cols)) === -1) cols = 'auto';

  function buildCategoryEl(cat) {
    var catEl = document.createElement('div');
    catEl.className = 'category';
    var h2 = document.createElement('h2');
    h2.textContent = cat.name || '';
    catEl.appendChild(h2);
    var entries = document.createElement('div');
    entries.className = 'entries';
    entries.setAttribute('data-cols', String(cols));
    (cat.entries || []).forEach(function(e){
      var row = document.createElement('div');
      row.className = 'entry' + (e.available ? ' available' : '');
      var id = document.createElement('span');
      id.className = 'id';
      id.textContent = (e.identifier || '') + ':';
      var text = document.createElement('div');
      text.className = 'text';
      var nm = document.createElement('span');
      nm.className = 'nm';
      nm.textContent = e.name || '';
      text.appendChild(nm);
      if (e.subtitle) {
        var sub = document.createElement('span');
        sub.className = 'sub';
        sub.textContent = e.subtitle;
        text.appendChild(sub);
      }
      row.appendChild(id);
      row.appendChild(text);
      entries.appendChild(row);
    });
    catEl.appendChild(entries);
    return catEl;
  }

  var stage = scroller; // the clip window between header & footer
  var N = 4;            // panels in the ring (2 tile the screen, 1 dwells below, 1 above)
  var baseStyle = document.createElement('style');
  baseStyle.textContent =
    '.panel{ position:absolute; left:0; right:0; top:0; overflow:hidden; contain:paint; will-change:transform; backface-visibility:hidden; }' +
    '.pcontent{ position:absolute; left:0; right:0; top:0; padding:0 48px; }';
  document.head.appendChild(baseStyle);
  var scrollStyle = document.createElement('style');
  scrollStyle.id = 'dir-scroll-kf';
  document.head.appendChild(scrollStyle);

  // ----- scroll: a ring of compositor-animated, viewport-tall panels -----
  // Animating one tall track fails on Firefox (it won't composite a transform bigger than ~1.1x the
  // viewport / 4096px and falls back to a stuttering main-thread animation) and churns GPU tiles even
  // on Chromium. Instead we run N panels, each exactly one stage-height tall (overflow:hidden +
  // contain:paint clamp each compositor layer to that box). Each panel is a static window onto a full
  // copy of the directory (positioned by a static inner translateY = -slice); the PANEL is slid
  // rigidly upward by ONE CSS @keyframes animation, and the panels are phase-locked by negative
  // animation-delay so two always tile the screen while one dwells off-screen below and one above.
  // There is NO per-frame JS — "scrolling" is the compositor sliding pre-rasterized viewport-sized
  // textures, so nothing on the main thread (GC, extensions, the host player) can stutter it. On each
  // off-screen wrap a panel jumps its slice N screens ahead (content already built — nothing to load
  // when it reappears) and, if a data refresh is pending, rebuilds its content THEN, safely off-screen.
  var panels = [];       // [{el, content, version, slice}]
  var Sh = 0;            // panel / stage height
  var C = 0;             // looped directory height (one full copy)
  var speedPxSec = 0;
  var contentVersion = 0;
  var pending = null;    // a queued data refresh, picked up per-panel while off-screen

  function fillContent(el) { // full directory + a clone of the top (>= one screen) for the within-panel wrap
    var arr = Array.isArray(cfg.categories) ? cfg.categories : [];
    arr.forEach(function(c){ el.appendChild(buildCategoryEl(c)); });
    var full = el.scrollHeight; // == C (one full directory)
    var i = 0, guard = arr.length * 4 + 1;
    while ((el.scrollHeight - full) < Sh + 4 && arr.length && i < guard) {
      el.appendChild(buildCategoryEl(arr[i % arr.length])); i++;
    }
    return full;
  }

  function globalScroll() { return speedPxSec * ((document.timeline.currentTime || 0) / 1000); }
  function mod(a, n) { return n > 0 ? ((a % n) + n) % n : 0; }
  function setSlice(p, off) { p.slice = off; p.content.style.transform = 'translate3d(0,' + (-off) + 'px,0)'; }

  function seedSlices() { // four consecutive screens, matching the lanes' physical phase (delays 0..-3T)
    var base = globalScroll();
    var laneStart = [2 * Sh, 1 * Sh, 0, -1 * Sh];
    panels.forEach(function(p, i){ setSlice(p, mod(base + laneStart[i % 4], C)); });
  }

  function onWrap(p) { // fires as a panel wraps to the bottom (off-screen); rebuild + advance N screens
    if (pending && p.version !== pending.version) {
      p.content.replaceChildren();
      C = fillContent(p.content); // all panels share the same data => same C
      p.version = pending.version;
    }
    setSlice(p, mod(p.slice + N * Sh, C));
  }

  function setup() {
    layoutScroller();
    Sh = stage.getBoundingClientRect().height || window.innerHeight;
    stage.replaceChildren();
    panels = [];
    for (var i = 0; i < N; i++) {
      var el = document.createElement('div'); el.className = 'panel'; el.setAttribute('data-lane', i);
      el.style.height = Sh + 'px';
      var content = document.createElement('div'); content.className = 'pcontent';
      el.appendChild(content);
      stage.appendChild(el);
      panels.push({ el: el, content: content, version: contentVersion, slice: 0 });
    }
    C = fillContent(panels[0].content);
    for (var j = 1; j < N; j++) fillContent(panels[j].content);
    speedPxSec = (C <= Sh) ? MIN_SCROLL_PX_SEC : (SPEEDS[cfg.scroll_speed] || SPEEDS.medium);
    var T = Sh / speedPxSec, dur = N * T;
    var kf = '@keyframes dir-pan { from { transform: translate3d(0,' + (2 * Sh) + 'px,0); } to { transform: translate3d(0,' + (-2 * Sh) + 'px,0); } }';
    kf += '.panel{ animation: dir-pan ' + dur + 's linear infinite; }';
    for (var k = 0; k < N; k++) kf += '.panel[data-lane="' + k + '"]{ animation-delay: ' + (-k * T).toFixed(4) + 's; }';
    scrollStyle.textContent = kf;
    seedSlices();
    panels.forEach(function(p){ p.el.addEventListener('animationiteration', function(){ onWrap(p); }); });
  }

  // wait for images (logo + bgs) to load before the first layout, so heights are correct
  var pendingImgs = Array.from(document.images).filter(function(i){ return !i.complete; });
  if (pendingImgs.length === 0) {
    setup();
  } else {
    var built = false, build = function(){ if (!built) { built = true; setup(); } };
    pendingImgs.forEach(function(i){
      i.addEventListener('load', build, { once:true });
      i.addEventListener('error', build, { once:true });
    });
    setTimeout(build, 5000); // hard timeout so we never hang
  }

  // re-layout on resize (debounced) — rebuild the ring; globalScroll() keeps the same content position
  var rT;
  window.addEventListener('resize', function(){
    clearTimeout(rT);
    rT = setTimeout(setup, 250);
  });

  // ----- live data refresh: poll data.json; re-render ONLY when the entries changed -----
  // Mirrors the directory-search poll. data.json is THIS board's own feed (relative URL,
  // CORS-open, no-store). Diff the categories signature and rebuild IN PLACE only on a real
  // change, so an unchanged poll never touches the running scroll (no periodic reset).
  var lastSig = JSON.stringify(cfg.categories || []);
  setInterval(function(){
    if (document.hidden) return;
    fetch('data.json', { cache: 'no-store' })
      .then(function(r){ return r.ok ? r.json() : Promise.reject(r.status); })
      .then(function(data){
        var cats = data && Array.isArray(data.categories) ? data.categories : [];
        var sig = JSON.stringify(cats);
        if (sig === lastSig) return;      // unchanged -> leave the scroll running untouched
        lastSig = sig;
        cfg.categories = cats;
        contentVersion++;                 // queue it; each panel adopts it on its next off-screen wrap
        pending = { version: contentVersion };
      })
      .catch(function(){ /* transient error -> keep last-good board */ });
  }, REFRESH_MS);

  // ----- pixel shift (anti-burn-in): every 5 min, shift .page 0-3px random dir -----
  var page = document.getElementById('page');
  setInterval(function(){
    var dx = Math.floor(Math.random() * 7) - 3; // -3..+3
    var dy = Math.floor(Math.random() * 7) - 3;
    page.style.transform = 'translate(' + dx + 'px, ' + dy + 'px)';
  }, 5 * 60 * 1000);
})();
</script>
</body></html>`;
}

// Friendly full-page fallback when a directory-search points at a missing or
// non-directory-board source. Matches the "Unknown widget" fallback tone.
function renderDirectorySearchMissing() {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Directory Search</title></head>
<body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;text-align:center;padding:24px;box-sizing:border-box;color:#fff;background:#1a1a2e;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif">
<div style="max-width:640px"><h1 style="font-size:2.2em;font-weight:600;margin:0 0 14px">Directory source not found</h1><p style="opacity:0.7;font-size:1.2em;margin:0;line-height:1.4">Pick a directory board in the widget settings.</p></div>
</body></html>`;
}

// Interactive walk-up search over an existing directory-board's entries. It
// REFERENCES the source board by id (no data copy): the board scrolls on a main
// screen while this lets someone find an entry instantly on a tablet.
function renderDirectorySearch(c) {
  c = c || {};
  const src = db.prepare('SELECT * FROM widgets WHERE id = ?').get(c.source_widget_id);
  if (!src || src.widget_type !== 'directory-board') return renderDirectorySearchMissing();
  let categories = [];
  try {
    const sc = JSON.parse(src.config || '{}');
    categories = Array.isArray(sc.categories) ? sc.categories : [];
  } catch (e) { categories = []; }

  // Inline everything the page needs as one JSON blob, guarded the same way the
  // board does. All user text is rendered via textContent below — never concat.
  const payload = {
    categories: categories,
    source_widget_id: src.id,
    title: c.title || '',
    logo_url: c.logo_url || '',
    theme: c.theme === 'light' ? 'light' : 'dark',
    placeholder_text: c.placeholder_text || 'Search…',
    show_onscreen_keyboard: c.show_onscreen_keyboard !== false,
  };
  const configJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  return `<!DOCTYPE html><html lang="en"><head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Directory Search</title>
<style>
  * { margin:0; padding:0; box-sizing:border-box; }
  html, body { width:100%; height:100%; }
  body {
    font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;
    color:#fff; background:#1a1a2e;
    display:flex; flex-direction:column; height:100vh; overflow:hidden;
  }
  body.light { color:#1a1a2e; background:#f5f5f5; }

  .header { flex:0 0 auto; text-align:center; padding:20px 24px 8px; }
  .header img.logo { max-height:90px; max-width:320px; object-fit:contain; margin:0 auto 8px; display:block; }
  .header h1 { font-size:40px; font-weight:600; letter-spacing:0.01em; }

  .searchbar { flex:0 0 auto; padding:10px 24px; }
  #q {
    width:100%; font-size:34px; padding:18px 22px; border-radius:14px; color:inherit; outline:none;
    border:2px solid rgba(255,255,255,0.2); background:rgba(255,255,255,0.08);
  }
  #q:focus { border-color:#4a9eff; }
  #q::placeholder { color:rgba(255,255,255,0.4); }
  body.light #q { border-color:rgba(0,0,0,0.15); background:#fff; }
  body.light #q:focus { border-color:#2563eb; }
  body.light #q::placeholder { color:rgba(0,0,0,0.4); }

  .results { flex:1 1 auto; overflow-y:auto; padding:8px 24px 16px; -webkit-overflow-scrolling:touch; }
  .msg { text-align:center; opacity:0.55; font-size:26px; padding:48px 16px; line-height:1.4; }

  .group { margin-bottom:22px; }
  .group h2 {
    font-size:22px; font-weight:500; letter-spacing:0.06em; text-transform:uppercase; opacity:0.6;
    padding:14px 0 8px; border-bottom:1px solid rgba(255,255,255,0.15); margin-bottom:10px;
  }
  body.light .group h2 { border-bottom-color:rgba(0,0,0,0.12); }

  .entry { display:flex; align-items:baseline; padding:10px 8px; font-size:30px; line-height:1.3; border-radius:8px; }
  .entry:nth-child(even) { background:rgba(255,255,255,0.03); }
  body.light .entry:nth-child(even) { background:rgba(0,0,0,0.03); }
  .entry .id { font-weight:700; min-width:2.6em; flex-shrink:0; margin-right:14px; }
  .entry .text { display:flex; flex-direction:column; flex:1; min-width:0; }
  .entry .nm { font-weight:400; }
  .entry .sub { font-size:0.6em; opacity:0.6; margin-top:3px; }
  .entry.available, .entry.available .id { color:#00ff00; }
  body.light .entry.available, body.light .entry.available .id { color:#059669; }

  /* The keyboard is sized against the VIEWPORT, not in fixed px. A panel's CSS viewport is its
     physical resolution divided by its density, so a 1080p screen at 240dpi presents only 1280x720
     CSS px - and a keyboard laid out for 1920x1080 then eats ~37% of the height instead of ~24%.
     The viewport rule below scales it down on short screens; the default keeps the original
     1080px layout and the smallest rule keeps keys tappable on very short screens. */
  .keyboard { flex:0 0 auto; padding:8px 12px 14px; background:rgba(0,0,0,0.25); user-select:none; }
  body.light .keyboard { background:rgba(0,0,0,0.05); }
  .krow { display:flex; justify-content:center; margin-bottom:6px; }
  .krow > * + * { margin-left:6px; }
  .key {
    flex:1 1 0; max-width:96px; min-width:0;
    height:56px; font-size:24px; text-transform:uppercase;
    border:0; border-radius:8px; background:rgba(255,255,255,0.12); color:inherit; cursor:pointer;
  }
  .key:active { background:#4a9eff; color:#fff; }
  body.light .key { background:#fff; box-shadow:0 1px 2px rgba(0,0,0,0.15); }
  .key-space { flex:4 1 0; max-width:none; text-transform:none; }
  .key-wide { flex:2 1 0; max-width:none; text-transform:none; }

  @media (max-width:700px) {
    .header h1 { font-size:30px; }
    #q { font-size:26px; padding:14px 16px; }
    .entry { font-size:24px; }
  }
  @media (max-height:1050px) {
    .keyboard { padding:0.8vh 12px 1.3vh; }
    .krow { margin-bottom:0.6vh; }
    .krow > * + * { margin-left:0.6vh; }
    .key { height:5.3vh; font-size:2.3vh; }
  }
  @media (max-height:650px) {
    .keyboard { padding:5px 12px 8px; }
    .krow { margin-bottom:4px; }
    .krow > * + * { margin-left:4px; }
    .key { height:34px; font-size:15px; }
  }
</style>
</head>
<body>
  <header class="header" id="header"></header>
  <div class="searchbar"><input id="q" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"></div>
  <div class="results" id="results"></div>
  <div class="keyboard" id="keyboard"></div>
<script>
(function(){
  var cfg = ${configJson};
  if (cfg.theme === 'light') document.body.classList.add('light');

  function safeImgUrl(u) {
    return typeof u === 'string' && (u.indexOf('/') === 0 || /^https?:\\/\\//.test(u) || /^data:image\\//.test(u)) ? u : '';
  }

  // ----- header -----
  var header = document.getElementById('header');
  var logoSrc = safeImgUrl(cfg.logo_url);
  if (logoSrc) {
    var img = document.createElement('img');
    img.className = 'logo'; img.src = logoSrc; img.alt = '';
    header.appendChild(img);
  }
  // A logo replaces the title text — showing both stacks the wordmark over the name.
  if (cfg.title && !logoSrc) {
    var h1 = document.createElement('h1');
    h1.textContent = cfg.title;
    header.appendChild(h1);
  }
  if (!logoSrc && !cfg.title) header.style.display = 'none';

  // ----- flatten source entries (preserve category order) -----
  function buildFlat(categories) {
    var out = [];
    (Array.isArray(categories) ? categories : []).forEach(function(cat){
      var cn = cat && cat.name != null ? String(cat.name) : '';
      var entries = cat && Array.isArray(cat.entries) ? cat.entries : [];
      entries.forEach(function(e){
        var item = {
          cat: cn,
          identifier: e && e.identifier != null ? String(e.identifier) : '',
          name: e && e.name != null ? String(e.name) : '',
          subtitle: e && e.subtitle != null ? String(e.subtitle) : '',
          available: !!(e && e.available)
        };
        item._h = (item.identifier + ' ' + item.name + ' ' + item.subtitle).toLowerCase();
        out.push(item);
      });
    });
    return out;
  }
  var flat = buildFlat(cfg.categories);

  var input = document.getElementById('q');
  input.placeholder = cfg.placeholder_text || '';
  var results = document.getElementById('results');
  var HINT = 'Start typing to search the directory…';
  var NO_MATCHES = 'No matches';

  function showMessage(msg) {
    results.textContent = '';
    var d = document.createElement('div');
    d.className = 'msg';
    d.textContent = msg;
    results.appendChild(d);
  }

  function render(q) {
    q = (q || '').trim().toLowerCase();
    if (!q) { showMessage(HINT); return; }
    var matches = flat.filter(function(e){ return e._h.indexOf(q) !== -1; });
    if (!matches.length) { showMessage(NO_MATCHES); return; }
    var order = [], groups = {};
    matches.forEach(function(e){
      if (!groups[e.cat]) { groups[e.cat] = []; order.push(e.cat); }
      groups[e.cat].push(e);
    });
    results.textContent = '';
    order.forEach(function(cn){
      var group = document.createElement('div');
      group.className = 'group';
      if (cn) {
        var h2 = document.createElement('h2');
        h2.textContent = cn;
        group.appendChild(h2);
      }
      groups[cn].forEach(function(e){
        var row = document.createElement('div');
        row.className = 'entry' + (e.available ? ' available' : '');
        var id = document.createElement('span');
        id.className = 'id';
        id.textContent = e.identifier;
        var text = document.createElement('div');
        text.className = 'text';
        var nm = document.createElement('span');
        nm.className = 'nm';
        nm.textContent = e.name;
        text.appendChild(nm);
        if (e.subtitle) {
          var sub = document.createElement('span');
          sub.className = 'sub';
          sub.textContent = e.subtitle;
          text.appendChild(sub);
        }
        row.appendChild(id);
        row.appendChild(text);
        group.appendChild(row);
      });
      results.appendChild(group);
    });
    results.scrollTop = 0;
  }

  // ----- debounced input (~120ms) -----
  var dT;
  function onInput() { clearTimeout(dT); dT = setTimeout(function(){ render(input.value); }, 120); }
  input.addEventListener('input', onInput);

  // ----- on-screen keyboard (drives the same filter path as typing) -----
  if (cfg.show_onscreen_keyboard) {
    /* Tell the platform not to raise ITS keyboard for this field. We autofocus a real
       <input>, which on Android is the signal to throw the system IME over the bottom of
       the screen - directly on top of the keyboard we draw below, so a directory panel
       showed Google's keyboard (mic, GIF and emoji keys included) and never showed its
       own. The buttons write input.value directly, so suppressing the platform keyboard
       costs nothing here. Ignored by browsers that don't know inputmode, which is the
       right fallback: a desktop preview keeps behaving exactly as before. */
    input.setAttribute('inputmode', 'none');
    var kb = document.getElementById('keyboard');
    function press(ch) { input.value += ch; try { input.focus(); } catch(e){} onInput(); }
    ['1234567890','qwertyuiop','asdfghjkl','zxcvbnm'].forEach(function(r){
      var rowEl = document.createElement('div');
      rowEl.className = 'krow';
      r.split('').forEach(function(ch){
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'key'; b.textContent = ch;
        b.addEventListener('click', function(){ press(ch); });
        rowEl.appendChild(b);
      });
      kb.appendChild(rowEl);
    });
    var act = document.createElement('div');
    act.className = 'krow';
    var back = document.createElement('button');
    back.type = 'button'; back.className = 'key key-wide'; back.textContent = '\\u232B';
    back.addEventListener('click', function(){ input.value = input.value.slice(0, -1); try { input.focus(); } catch(e){} onInput(); });
    var space = document.createElement('button');
    space.type = 'button'; space.className = 'key key-space'; space.textContent = 'space';
    space.addEventListener('click', function(){ press(' '); });
    var clear = document.createElement('button');
    clear.type = 'button'; clear.className = 'key key-wide'; clear.textContent = 'clear';
    clear.addEventListener('click', function(){ input.value = ''; try { input.focus(); } catch(e){} onInput(); });
    act.appendChild(back); act.appendChild(space); act.appendChild(clear);
    kb.appendChild(act);
  } else {
    var kbOff = document.getElementById('keyboard');
    if (kbOff) kbOff.style.display = 'none';
  }

  // ----- initial state + autofocus -----
  render('');
  try { input.focus(); } catch(e){}

  // ----- live sync: poll the source board so edits appear without a reload -----
  // The board's data.json sits next to this page (/api/widgets/<board>/data.json),
  // reached with a relative URL so it works behind any proxy/base path and from a
  // null-origin sandboxed iframe (data.json is CORS-open). We only rebuild + rerender
  // when the data actually changed, so a mid-search view isn't disturbed every tick.
  var SRC_ID = cfg.source_widget_id || '';
  var POLL_MS = 30000;
  var lastSig = JSON.stringify(cfg.categories || []);
  if (SRC_ID) {
    setInterval(function(){
      if (document.hidden) return;
      fetch('../' + encodeURIComponent(SRC_ID) + '/data.json', { cache: 'no-store' })
        .then(function(r){ return r.ok ? r.json() : Promise.reject(r.status); })
        .then(function(data){
          var cats = data && Array.isArray(data.categories) ? data.categories : [];
          var sig = JSON.stringify(cats);
          if (sig === lastSig) return;      // unchanged -> leave the view alone
          lastSig = sig;
          flat = buildFlat(cats);
          render(input.value);              // refresh results for the current query
        })
        .catch(function(){ /* transient error -> keep last-good data */ });
    }, POLL_MS);
  }
})();
</script>
</body></html>`;
}

// diag-smoothness: a self-contained frame-cadence tester for the ACTUAL panel. Two GPU-composited
// animations (a vertical scroll like the board + a fast sweep) plus a big on-screen HUD (FPS, refresh
// estimate, long-frame count, worst stall, SMOOTH/STALLING verdict) — so a stutter can be read off the
// panel screen with no console. If this stalls on real signage hardware, the hardware is the cause.
function renderDiagSmoothness(config) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Smoothness Diagnostic</title><style>
  *{box-sizing:border-box;margin:0;padding:0}
  html,body{height:100%}
  body{background:#0a0d13;color:#cbd4e4;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overflow:hidden;height:100vh}
  .bar{position:absolute;top:0;left:0;right:0;padding:1.4vh 2vw;border-bottom:1px solid #20293a;background:#0f1420;z-index:5}
  .bar h1{font-size:2.2vh;font-weight:700;letter-spacing:.02em}
  .bar p{font-size:1.7vh;color:#6d7789;margin-top:.4vh}
  .bar b{color:#54a6ff}
  .stage{position:absolute;top:0;left:0;right:0;bottom:0}
  .col{position:absolute;top:0;left:0;width:52%;height:100%;overflow:hidden;border-right:1px solid #20293a}
  .roll{position:absolute;left:0;right:0;top:0;will-change:transform;animation:roll 30s linear infinite}
  @keyframes roll{from{transform:translate3d(0,0,0)}to{transform:translate3d(0,-50%,0)}}
  .row{display:flex;align-items:center;padding:1.5vh 2vw;border-bottom:1px solid #20293a;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:2.6vh}
  .row > * + *{margin-left:1.4vw}
  .row .n{color:#54a6ff;min-width:3.2em;font-variant-numeric:tabular-nums}
  .row:nth-child(3n) .n{color:#37d391}
  .sweep{position:absolute;top:0;right:0;width:48%;height:100%;background:repeating-linear-gradient(90deg,#0f1420 0 3vw,#182234 3vw 6vw)}
  .marker{position:absolute;top:0;bottom:0;width:.5vw;background:#f5b451;box-shadow:0 0 3vw #f5b451;will-change:transform;animation:sweep 2s linear infinite}
  @keyframes sweep{from{transform:translateX(0)}to{transform:translateX(calc(48vw - .5vw))}}
  .tag{position:absolute;top:1.5vh;font-family:ui-monospace,monospace;font-size:1.6vh;color:#6d7789;z-index:2}
  .col .tag{left:1.5vw;background:#0a0d13;padding:.4vh .8vw;border-radius:4px}
  .sweep .tag{right:1.5vw}
  .hud{position:absolute;left:50%;bottom:3vh;transform:translateX(-50%);background:rgba(12,16,24,.94);border:1px solid #20293a;border-radius:14px;padding:2.2vh 2.4vw;min-width:64vw;z-index:6;box-shadow:0 1.4vh 4vh rgba(0,0,0,.55)}
  .verdict{display:flex;align-items:center;margin-bottom:1.8vh}
  .verdict > * + *{margin-left:1.4vw}
  .dot{width:1.8vh;height:1.8vh;border-radius:50%;background:#6d7789}
  .verdict.smooth .dot{background:#37d391;box-shadow:0 0 0 .6vh rgba(55,211,145,.16)}
  .verdict.stall .dot{background:#ff5d5d;box-shadow:0 0 0 .6vh rgba(255,93,93,.18)}
  .verdict .txt{font-size:3.4vh;font-weight:750;letter-spacing:.01em}
  .verdict.smooth .txt{color:#37d391}.verdict.stall .txt{color:#ff5d5d}
  .verdict .sub{font-size:1.9vh;color:#6d7789;font-weight:400;margin-left:auto;text-align:right}
  .grid{display:grid;grid-template-columns:repeat(4,1fr);margin-bottom:1.4vh}
  .stat{background:#121826;border:1px solid #20293a;border-radius:10px;padding:1.2vh 1vw;margin:0 .6vw}
  .stat .k{font-size:1.4vh;text-transform:uppercase;letter-spacing:.08em;color:#6d7789}
  .stat .v{font-family:ui-monospace,Menlo,monospace;font-size:4vh;font-variant-numeric:tabular-nums;margin-top:.4vh}
  .stat .v small{font-size:1.8vh;color:#6d7789}
  .log{font-family:ui-monospace,Menlo,monospace;font-size:1.7vh;color:#6d7789;height:2.4vh;overflow:hidden}
  .log b{color:#ff5d5d}
  </style></head><body>
  <div class="bar"><h1>Panel Smoothness Diagnostic</h1><p>Two GPU-composited animations, zero app logic. If the scroll or the yellow bar <b>skips</b> — or the HUD reads STALLING — this <b>panel/hardware</b> is dropping frames.</p></div>
  <div class="stage">
    <div class="col"><div class="tag">TEST 1 &middot; vertical scroll</div><div class="roll" id="roll"></div></div>
    <div class="sweep"><div class="tag">TEST 2 &middot; fast sweep</div><div class="marker"></div></div>
    <div class="hud">
      <div class="verdict" id="verdict"><span class="dot"></span><span class="txt" id="vtxt">measuring&hellip;</span><span class="sub" id="vsub">collecting frames</span></div>
      <div class="grid">
        <div class="stat"><div class="k">FPS now</div><div class="v" id="fps">&ndash;</div></div>
        <div class="stat"><div class="k">Refresh est.</div><div class="v" id="hz">&ndash;<small> Hz</small></div></div>
        <div class="stat"><div class="k">Long frames</div><div class="v" id="long">0<small> &gt;50ms</small></div></div>
        <div class="stat"><div class="k">Worst stall</div><div class="v" id="worst">0<small> ms</small></div></div>
      </div>
      <div class="log" id="log">no stalls yet &middot; a healthy panel shows 0 long frames</div>
    </div>
  </div>
  <script>
  (function(){
    var roll=document.getElementById('roll'),half='',i;
    for(i=1;i<=26;i++){ half+='<div class="row"><span class="n">'+(100+i)+'</span><span class="t">Directory line '+i+'</span></div>'; }
    roll.innerHTML=half+half;
    var last=0,worst=0,longCount=0,recent=[],dts=[],started=0,lastPaint=0;
    var elFps=document.getElementById('fps'),elHz=document.getElementById('hz'),elLong=document.getElementById('long'),
        elWorst=document.getElementById('worst'),elLog=document.getElementById('log'),verdict=document.getElementById('verdict'),
        vtxt=document.getElementById('vtxt'),vsub=document.getElementById('vsub');
    function median(a){ var b=a.slice().sort(function(x,y){return x-y}); return b[Math.floor(b.length/2)]||0; }
    function paint(ts){
      var med=median(dts)||16.7;
      elFps.innerHTML=(1000/med).toFixed(0);
      elHz.innerHTML=(1000/med).toFixed(0)+'<small> Hz</small>';
      elLong.innerHTML=longCount+'<small> &gt;50ms</small>';
      elWorst.innerHTML=worst.toFixed(0)+'<small> ms</small>';
      if(recent.length) elLog.innerHTML=recent.join(' \\u00b7 ');
      var el=ts-started;
      if(el>4000){
        if(longCount===0){ verdict.className='verdict smooth'; vtxt.innerHTML='SMOOTH'; vsub.innerHTML='0 long frames &mdash; this panel animates cleanly'; }
        else { verdict.className='verdict stall'; vtxt.innerHTML='STALLING'; vsub.innerHTML=longCount+' long frame'+(longCount>1?'s':'')+' &mdash; this panel is dropping frames'; }
      } else { vsub.innerHTML='collecting frames&hellip; '+(el/1000).toFixed(0)+'s'; }
    }
    function frame(ts){
      if(!started) started=ts;
      if(last){ var dt=ts-last; dts.push(dt); if(dts.length>180) dts.shift();
        if(dt>50){ longCount++; if(dt>worst) worst=dt;
          recent.unshift('<b>'+dt.toFixed(0)+'ms</b> @ '+((ts-started)/1000).toFixed(0)+'s'); if(recent.length>3) recent.pop(); }
      }
      last=ts;
      if(ts-lastPaint>250){ lastPaint=ts; paint(ts); }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
    // the player appends ?device=<id> to the render URL so telemetry can be keyed to THIS panel.
    var DEVID=''; try{ var mm=(location.search||'').match(/[?&](?:device|d)=([^&]+)/); if(mm) DEVID=decodeURIComponent(mm[1]); }catch(e){}
    // report the snapshot back to the server (relative 'telemetry' -> /api/widgets/<id>/telemetry).
    // text/plain keeps it a CORS-simple request (no preflight) from the null-origin sandboxed iframe.
    function report(){
      try{
        var med=median(dts)||16.7, now=(typeof performance!=='undefined'&&performance.now)?performance.now():Date.now();
        var payload={device:DEVID,fps:Math.round(1000/med),refreshHz:Math.round(1000/med),longFrames:longCount,worstStallMs:Math.round(worst),
          elapsedS:started?Math.round((now-started)/1000):0,
          verdict:(started&&(now-started>4000))?(longCount?'STALLING':'SMOOTH'):'measuring',
          recent:recent.slice(0,3).map(function(s){return s.replace(/<[^>]+>/g,'');}),
          vp:window.innerWidth+'x'+window.innerHeight,dpr:window.devicePixelRatio||1,ua:(navigator.userAgent||'').slice(0,180)};
        fetch('telemetry',{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify(payload),keepalive:true})['catch'](function(){});
      }catch(e){}
    }
    setInterval(report,2500);
  })();
  </script></body></html>`;
}

module.exports = router;
module.exports.renderWidgetHtml = renderWidgetHtml;
module.exports.ownMessages = ownMessages;
module.exports.renderLegacyRoomDisplay = renderLegacyRoomDisplay;
module.exports.renderLegacySocial = renderLegacySocial;
module.exports.dataResolverFor = dataResolverFor;
module.exports.imageResolverFor = imageResolverFor;
module.exports.widgetIframeSandboxForWorkspace = widgetIframeSandboxForWorkspace;
module.exports.legacyWeatherSnapshot = legacyWeatherSnapshot;
module.exports.scriptJson = scriptJson;
module.exports.legacyWeatherCache = legacyWeatherCache;
