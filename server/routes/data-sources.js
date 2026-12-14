'use strict';

/**
 * Data Sources & Integrations REST API Routes for ScreenTinker.
 */

const express = require('express');
const router = express.Router();
// Abuse backstop (lib/backstop-limiter.js): already counted app-wide; here so this router is never unguarded.
router.use(require('../lib/backstop-limiter'));
const crypto = require('crypto');
const { db } = require('../db/database');
const { syncDataSource, withFetchSlot, bumpDependentWidgets } = require('../lib/data-sources/service');
const { resolveIcalData } = require('../lib/data-sources/ical-resolver');
const { resolveWeatherData, validateWeatherConfig, WEATHER_TEXT } = require('../lib/data-sources/weather-resolver');
const { requireWorkspaceWrite, canWrite } = require('../lib/permissions');
const { parseSafeUrl } = require('../lib/ssrf-guard');
const { makePluginFetch } = require('../lib/plugins/egress');
const { isRealTimezone } = require('../lib/device-timezone');
const { notTextField, notTextBody } = require('../lib/api-errors');
const pluginRegistry = require('../lib/plugins/registry');
const { redactSecrets, mergeSecrets, encryptSecrets, decryptSecrets, fieldsForDataSource } = require('../lib/plugins/secrets');
const { getBuiltinType } = require('../lib/data-sources/builtin-types');
const { auditFromReq } = require('../lib/audit');
const slugRefs = require('../lib/data-sources/slug-refs');

function isSupportedDataSourceType(type) {
  return type === 'ical' || type === 'weather' || !!getBuiltinType(type) || pluginRegistry.hasDataSource(type);
}

// The message a failed test or sync may show. A UserFacingError (lib/data-sources/http.js) was
// written for the operator and reveals nothing a public URL did not; anything else stays generic.
function testErrorMessage(type, err) {
  if (err && typeof err.userMessage === 'string' && err.userMessage) return require('../lib/data-sources/service').cleanErrorText(err.userMessage, 300) || 'Sync failed';
  if (type === 'weather') return 'Could not fetch the weather. Check the location and try again.';
  if (type === 'sheets') return 'Could not reach Google Sheets. Check the link and try again.';
  if (type === 'rss') return 'Could not fetch the feed. Check the address and try again.';
  if (type === 'square') return 'Could not reach Square. Try again in a minute.';
  if (type === 'shopify') return 'Could not reach the Shopify store. Check the address and try again.';
  if (type === 'homeassistant') return 'Could not reach Home Assistant. Check the address. One on your own network must also be allowed by the server administrator (docs/outbound-requests.md).';
  return 'Could not fetch or parse the data source. Check the URL and try again.';
}

// Two configs share a secret destination when their `url` fields resolve to the same origin.
// A missing or unparseable URL on either side counts as "different" so we fail closed and never
// forward a stored secret to a URL it was not saved for. A built-in type with no `url` (Square,
// Shopify) names its destination itself — the same Shopify store, the same Square environment.
function sameSecretDestination(a, b, type) {
  const builtin = type ? getBuiltinType(type) : null;
  if (builtin && typeof builtin.secretDestination === 'function') {
    const da = builtin.secretDestination(a);
    return da != null && da === builtin.secretDestination(b);
  }
  const originOf = (cfg) => {
    const u = cfg && typeof cfg.url === 'string' ? cfg.url : '';
    try { return new URL(u).origin.toLowerCase(); } catch (_) { return null; }
  };
  const oa = originOf(a);
  return oa !== null && oa === originOf(b);
}

// Helper to generate a clean URL-friendly slug
// Accents are folded first, so "Café menu" is cafe_menu, not caf_menu (the dashboard's toSlug in
// frontend/js/views/data-sources.js mirrors this). A letter with no ASCII form is still dropped.
const SLUG_FOLD = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i' };
function toSlug(str) {
  return String(str || '')
    .toLowerCase()
    .trim()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[ßæœøłđðþı]/g, (ch) => SLUG_FOLD[ch])
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '_')
    .replace(/^_|_$/g, '') || 'source';
}

function sanitizeConfigForRole(cfg, req, type) {
  if (!cfg || typeof cfg !== 'object') return {};
  const fields = fieldsForDataSource(type);
  let safe = redactSecrets(cfg, fields);
  if (canWrite(req)) return safe;
  if (safe.url) {
    try {
      const u = new URL(safe.url);
      if (u.search) u.search = '?***';
      if (u.username) u.username = '***';
      if (u.password) u.password = '***';
      safe.url = u.toString();
    } catch (_) {
      safe.url = '***';
    }
  }
  // A Google Sheet link IS the read grant for every tab of that spreadsheet, and a REST body can
  // carry credentials of its own: a read-only member sees the data, not the keys to the source.
  if (type === 'sheets' && safe.url) safe.url = 'https://docs.google.com/spreadsheets/d/***';
  // A private calendar address carries its key in the PATH (Google ".../private-<key>/basic.ics",
  // iCloud ".../published/2/<key>", Outlook ".../<key>/calendar.ics"), which the query redaction
  // above does not touch: a read-only member sees the host only (#1002).
  if (type === 'ical' && safe.url) {
    const m = /^([a-z][a-z0-9+.-]*:\/\/[^/?#]*)/i.exec(String(safe.url));
    safe.url = m ? `${m[1]}/***` : '***';
  }
  if (safe.body) safe.body = '[redacted]';
  if (safe.ics_data) safe.ics_data = '[redacted]';
  if (safe.raw_data) safe.raw_data = '[redacted]';
  if (safe.raw_ics) safe.raw_ics = '[redacted]';
  // Half of a Shopify app's credential pair; the secret is already blank, the ID is not for viewers.
  if (safe.client_id) safe.client_id = '';
  return safe;
}

function validateDataSourceConfig(type, config) {
  if (!config || typeof config !== 'object') return null;

  // Weather has its own schema (location or coordinates, units, locale, 'auto' timezone) and makes
  // no request to a user-supplied URL, so the iCal URL / IANA checks below do not apply to it.
  if (type === 'weather') return validateWeatherConfig(config);
  const builtin = getBuiltinType(type);
  if (builtin) {
    const msg = builtin.validate(config);
    if (msg) return msg;
    // The same SSRF pre-check as iCal, so an internal address is refused at save time rather
    // than failing on every sync. (The guarded request re-checks every hop regardless.)
    if (builtin.network && config.url) {
      try { parseSafeUrl(String(config.url).trim()); } catch (err) {
        return err.reason && err.reason.startsWith('blocked-ip') ? require('../lib/data-sources/service').notAllowedMessage() : 'Invalid URL format';
      }
    }
    return null;
  }

  if (config.timezone) {
    const tzStr = String(config.timezone).trim();
    if (!isRealTimezone(tzStr)) {
      return `Invalid IANA timezone: "${config.timezone}"`;
    }
  }

  const hasInline = Boolean(config.ics_data || config.raw_data || config.raw_ics);
  if (config.url && !hasInline) {
    try {
      parseSafeUrl(config.url);
    } catch (err) {
      if (err.reason === 'userinfo') {
        return 'URLs with basic-auth credentials (username/password) are not allowed';
      }
      if (err.reason === 'bad-scheme') {
        return 'URL must use HTTP, HTTPS, or webcal protocol';
      }
      if (err.reason && err.reason.startsWith('blocked-ip')) {
        return require('../lib/data-sources/service').notAllowedMessage();
      }
      return 'Invalid URL format';
    }
  }

  return null;
}

// ─── GET /api/data-sources (List all in current workspace) ─────────────────────
router.get('/', (req, res) => {
  const wsId = req.workspaceId;
  const rows = db.prepare(`
    SELECT id, workspace_id, slug, name, type, config, cached_data, last_fetched_at, last_status, last_error, image_status, created_at, updated_at
    FROM data_sources
    WHERE workspace_id = ?
    ORDER BY name ASC
  `).all(wsId);

  const parsed = rows.map(r => {
    let cfg = {};
    try { cfg = JSON.parse(r.config); } catch (_) {}
    let data = null;
    try { data = JSON.parse(r.cached_data || 'null'); } catch (_) {}
    return {
      ...r,
      config: sanitizeConfigForRole(cfg, req, r.type),
      data,
      ...imageFacts(r, wsId),
    };
  });

  res.json(parsed);
});

// #667: the languages a weather source can show its words in: one per file in weather-i18n, which is not the
// dashboard's own language list (there is a Danish weather file and no Danish dashboard).
router.get('/weather-languages', (req, res) => {
  res.json({ languages: Object.keys(WEATHER_TEXT).sort() });
});

router.get('/plugin-types', (req, res) => {
  res.json({ types: pluginRegistry.listDataSourceTypes() });
});

// ─── GET /api/data-sources/:id (Get single data source with live preview) ──────
router.get('/:id', (req, res) => {
  const wsId = req.workspaceId;
  const row = db.prepare('SELECT * FROM data_sources WHERE id = ? AND workspace_id = ?').get(req.params.id, wsId);
  if (!row) {
    return res.status(404).json({ error: 'Data source not found' });
  }

  let config = {};
  try { config = JSON.parse(row.config); } catch (_) {}

  let data = null;
  try { data = JSON.parse(row.cached_data || 'null'); } catch (_) {}

  res.json({
    ...row,
    config: sanitizeConfigForRole(config, req, row.type),
    data,
    ...imageFacts(row, wsId),
  });
});

/*
 * #940: the images this source's bound fields show (field -> local library URL, for the slide
 * editor's preview) and the last image pass (counts and operator-safe warnings, for this page).
 */
function imageFacts(row, wsId) {
  let status = null;
  try { status = row.image_status ? JSON.parse(row.image_status) : null; } catch (_) { status = null; }
  // A pass cut short by a restart leaves its running mark behind; past any pass's time budget it is stale.
  if (status && status.running) {
    const images = require('../lib/data-sources/images');
    const budgetSec = Math.ceil((images.LIMITS.syncBudgetMs + images.LIMITS.timeoutMs) / 1000) + 60;
    if (!(Number(status.started_at) > Math.floor(Date.now() / 1000) - budgetSec)) { const { running: _r, started_at: _s, ...rest } = status; status = rest; }
  }
  return { image_status: status, image_fields: require('../lib/data-sources/images').fieldImages(row.id, wsId) };
}

// ─── POST /api/data-sources/test (Test connection & preview live data) ─────────
router.post('/test', requireWorkspaceWrite, async (req, res, next) => {
  const { type, config } = req.body || {};
  if (!type || !config) {
    return res.status(400).json({ error: 'Type and config are required' });
  }

  if (!isSupportedDataSourceType(type)) {
    return res.status(400).json({ error: `Unsupported data source type: ${type}` });
  }

  let parsedConfig = config;
  if (typeof config === 'string') {
    try { parsedConfig = JSON.parse(config); }
    catch (_) { return res.status(400).json({ error: 'Config must be valid JSON' }); }
  }
  if (!parsedConfig || typeof parsedConfig !== 'object' || Array.isArray(parsedConfig)) {
    return res.status(400).json({ error: 'Config must be an object' });
  }

  const valErr = validateDataSourceConfig(type, parsedConfig);
  if (valErr) {
    return res.status(400).json({ error: valErr });
  }

  if (req.body.id) {
    const existing = db.prepare('SELECT config, type FROM data_sources WHERE id = ? AND workspace_id = ?')
      .get(req.body.id, req.workspaceId);
    // Only into a test of the SAME type: a stored REST token has no business in a Shopify test.
    if (existing && existing.type === type) {
      let prev = {};
      try { prev = decryptSecrets(JSON.parse(existing.config), fieldsForDataSource(existing.type || type)); } catch (_) {}
      // Only back-fill a stored secret when this test targets the SAME destination the secret was
      // saved for. GET redacts secrets from everyone (see sanitizeConfigForRole), so without this a
      // workspace writer could point an existing source at their own URL, have the stored token
      // merged in, and receive it -- a redaction bypass / credential-exfil path. Fail closed: if
      // either URL is missing or unparseable, do not merge, and the test runs without the secret.
      if (sameSecretDestination(parsedConfig, prev, type)) {
        parsedConfig = mergeSecrets(parsedConfig, prev, fieldsForDataSource(existing.type || type));
      }
    }
  }

  try {
    let previewData = null;
    const builtin = getBuiltinType(type);
    if (builtin) {
      const out = await withFetchSlot(() => builtin.resolve(parsedConfig, { now: new Date() }));
      // meta: what a connect form can offer next (Square's locations, Shopify's collections).
      return res.json({ status: 'ok', preview: out.data, table: out.table || null, raw: out.raw === undefined ? null : out.raw, meta: out.meta || null });
    }
    if (type === 'ical') {
      previewData = await withFetchSlot(() => resolveIcalData(parsedConfig));
    } else if (type === 'weather') {
      previewData = await withFetchSlot(() => resolveWeatherData(parsedConfig, { now: new Date() }));
    } else {
      const plugin = pluginRegistry.getDataSource(type);
      if (!plugin) return res.status(400).json({ error: `Unsupported data source type: ${type}` });
      previewData = await withFetchSlot(() => plugin.resolve(parsedConfig, {
        workspaceId: req.workspaceId,
        now: new Date(),
        log: (...args) => console.warn(`[plugin:${plugin.pluginId}]`, ...args),
        fetch: makePluginFetch(plugin.network && plugin.network.allow, { timeoutMs: 10000, maxBytes: 512 * 1024, responseType: 'text' }),
      }));
    }

    res.json({
      status: 'ok',
      preview: previewData,
    });
  } catch (err) {
    // Do NOT leak the raw upstream error to the caller: it can betray internal topology or
    // distinguish "connection refused" from "DNS failed", which aids SSRF reconnaissance.
    // Log the detail server-side and surface only a generic message.
    console.warn(`[data-sources] Test failed for type "${type}": ${err.message}`);
    res.status(422).json({
      status: 'error',
      error: testErrorMessage(type, err),
    });
  }
});

// ─── POST /api/data-sources (Create new data source) ───────────────────────────
router.post('/', requireWorkspaceWrite, (req, res) => {
  const wsId = req.workspaceId;
  if (!wsId) {
    return res.status(400).json({ error: 'Workspace ID is required' });
  }
  const { name, type, config, slug: customSlug } = req.body || {};
  const badText = notTextField(req.body, ['name', 'type', 'slug']);
  if (badText) return res.status(400).json(notTextBody(badText));

  if (!name || !type || !config) {
    return res.status(400).json({ error: 'Name, type, and config are required' });
  }

  if (!isSupportedDataSourceType(type)) {
    return res.status(400).json({ error: `Unsupported data source type: ${type}` });
  }

  let parsedConfig = config;
  if (typeof config === 'string') {
    try { parsedConfig = JSON.parse(config); }
    catch (_) { return res.status(400).json({ error: 'Config must be valid JSON' }); }
  }
  if (!parsedConfig || typeof parsedConfig !== 'object' || Array.isArray(parsedConfig)) {
    return res.status(400).json({ error: 'Config must be an object' });
  }

  const valErr = validateDataSourceConfig(type, parsedConfig);
  if (valErr) {
    return res.status(400).json({ error: valErr });
  }

  const cleanName = String(name).trim();
  let cleanSlug = customSlug ? toSlug(customSlug) : toSlug(cleanName);

  // Ensure slug uniqueness in workspace
  let uniqueSlug = cleanSlug;
  let counter = 1;
  while (db.prepare('SELECT 1 FROM data_sources WHERE workspace_id = ? AND slug = ?').get(wsId, uniqueSlug)) {
    uniqueSlug = `${cleanSlug}_${counter++}`;
  }

  const id = `ds_${crypto.randomUUID()}`;
  // Secret fields are encrypted at rest; the plaintext parsedConfig is kept only for the response
  // (where sanitizeConfigForRole redacts it anyway).
  const configJson = JSON.stringify(encryptSecrets(parsedConfig, fieldsForDataSource(type)));
  const nowSec = Math.floor(Date.now() / 1000);

  db.prepare(`
    INSERT INTO data_sources (id, workspace_id, slug, name, type, config, last_fetched_at, last_status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 0, 'pending', ?, ?)
  `).run(id, wsId, uniqueSlug, cleanName, type, configJson, nowSec, nowSec);

  auditFromReq(req, 'data_source.create', { id, type, slug: uniqueSlug });

  // Trigger initial sync in background
  const newRow = db.prepare('SELECT * FROM data_sources WHERE id = ?').get(id);
  syncDataSource(newRow, true).catch(err => {
    console.warn(`[data-sources] background initial sync failed for ${id}:`, err.message);
  });

  res.status(201).json({
    status: 'ok',
    id,
    slug: uniqueSlug,
    name: cleanName,
    type,
    config: sanitizeConfigForRole(parsedConfig, req, type),
    data: null,
  });
});

// ─── PUT /api/data-sources/:id (Update data source) ────────────────────────────
router.put('/:id', requireWorkspaceWrite, (req, res) => {
  const wsId = req.workspaceId;
  const { name, config, slug: customSlug, rewrite_tags: rewriteTags } = req.body || {};
  const badText = notTextField(req.body, ['name', 'slug']);
  if (badText) return res.status(400).json(notTextBody(badText));

  const existing = db.prepare('SELECT * FROM data_sources WHERE id = ? AND workspace_id = ?').get(req.params.id, wsId);
  if (!existing) {
    return res.status(404).json({ error: 'Data source not found' });
  }

  const cleanName = name ? String(name).trim() : existing.name;
  let cleanSlug = customSlug ? toSlug(customSlug) : existing.slug;

  if (cleanSlug !== existing.slug) {
    const collision = db.prepare('SELECT 1 FROM data_sources WHERE workspace_id = ? AND slug = ? AND id != ?').get(wsId, cleanSlug, req.params.id);
    if (collision) {
      return res.status(409).json({ error: `Slug "${cleanSlug}" is already taken in this workspace` });
    }
  }

  let configJson = existing.config;
  let parsedConfig = null;
  let plaintextChanged = false;
  if (config !== undefined) {
    parsedConfig = config;
    if (typeof config === 'string') {
      try { parsedConfig = JSON.parse(config); }
      catch (_) { return res.status(400).json({ error: 'Config must be valid JSON' }); }
    }
    if (!parsedConfig || typeof parsedConfig !== 'object' || Array.isArray(parsedConfig)) {
      return res.status(400).json({ error: 'Config must be an object' });
    }
    const valErr = validateDataSourceConfig(existing.type, parsedConfig);
    if (valErr) {
      return res.status(400).json({ error: valErr });
    }
    const fields = fieldsForDataSource(existing.type);
    let prev = {};
    try { prev = decryptSecrets(JSON.parse(existing.config), fields); } catch (_) {}
    // Merge against DECRYPTED stored secrets so a blank incoming secret keeps the real value.
    // ⚠️ Only when the edit keeps the SAME destination (same rule as POST /test). Otherwise an
    // editor could repoint `url` at their own host, have the stored token merged back, and the next
    // sync would deliver it there. A url change drops the stored secrets: the user re-enters them
    // (the form shows them blank anyway). Types with no `url` on either side (plugins whose host is
    // fixed by their network allow-list) have no repointable destination, so they keep merging.
    const urlLess = (c) => !c || c.url === undefined || c.url === null || c.url === '';
    const ownDestination = !!(getBuiltinType(existing.type) && getBuiltinType(existing.type).secretDestination);
    if (sameSecretDestination(parsedConfig, prev, existing.type) || (!ownDestination && urlLess(parsedConfig) && urlLess(prev))) {
      parsedConfig = mergeSecrets(parsedConfig, prev, fields);
    } else {
      parsedConfig = mergeSecrets(parsedConfig, {}, fields); // strips blank/"***" placeholders only
    }
    plaintextChanged = JSON.stringify(parsedConfig) !== JSON.stringify(prev);
    configJson = JSON.stringify(encryptSecrets(parsedConfig, fields)); // re-encrypt for storage
  } else {
    try { parsedConfig = decryptSecrets(JSON.parse(configJson), fieldsForDataSource(existing.type)); } catch (_) {}
  }

  const nowSec = Math.floor(Date.now() / 1000);

  db.prepare(`
    UPDATE data_sources
    SET name = ?, slug = ?, config = ?, updated_at = ?
    WHERE id = ? AND workspace_id = ?
  `).run(cleanName, cleanSlug, configJson, nowSec, req.params.id, wsId);

  // A new slug: the widgets that name the old one either follow it (rewrite_tags, which the
  // dashboard asks about first: GET /:id/references) or now resolve to '' — and either way their
  // rev must move, or the players keep the old values in the immutable render cache.
  let rewritten = [];
  if (cleanSlug !== existing.slug) {
    if (rewriteTags === true) rewritten = slugRefs.rewriteReferences(wsId, existing.slug, cleanSlug);
    bumpDependentWidgets({ slug: rewriteTags === true ? cleanSlug : existing.slug, workspace_id: wsId }, nowSec);
  }

  auditFromReq(req, 'data_source.update', { id: req.params.id, type: existing.type, slug: cleanSlug, config_changed: plaintextChanged, ...(cleanSlug !== existing.slug ? { old_slug: existing.slug, tags_rewritten: rewritten.length } : {}) });

  // Trigger refresh only if the config's plaintext actually changed (encryption is non-deterministic,
  // so a ciphertext comparison would always look "changed").
  const configChanged = plaintextChanged;
  if (configChanged) {
    const updatedRow = db.prepare('SELECT * FROM data_sources WHERE id = ?').get(req.params.id);
    syncDataSource(updatedRow, true).catch(err => {
      console.warn('[data-sources] background update sync failed for %s:', req.params.id, err.message);
    });
  }

  let existingData = null;
  try { existingData = JSON.parse(existing.cached_data || 'null'); } catch (_) {}

  res.json({
    status: 'ok',
    id: req.params.id,
    slug: cleanSlug,
    name: cleanName,
    type: existing.type,
    config: sanitizeConfigForRole(parsedConfig, req, existing.type),
    data: existingData,
    rewritten: rewritten.length,
  });
});

// ─── GET /api/data-sources/:id/references (Widgets that use this slug) ──────────
// Asked before a slug change, so renaming a source cannot silently empty its tags.
router.get('/:id/references', requireWorkspaceWrite, (req, res) => {
  const row = db.prepare('SELECT slug FROM data_sources WHERE id = ? AND workspace_id = ?').get(req.params.id, req.workspaceId);
  if (!row) return res.status(404).json({ error: 'Data source not found' });
  res.json({ slug: row.slug, widgets: slugRefs.findReferences(req.workspaceId, row.slug) });
});

// ─── POST /api/data-sources/:id/refresh (Force refresh) ─────────────────────────
router.post('/:id/refresh', requireWorkspaceWrite, async (req, res, next) => {
  try {
    const wsId = req.workspaceId;
    const row = db.prepare('SELECT * FROM data_sources WHERE id = ? AND workspace_id = ?').get(req.params.id, wsId);
    if (!row) {
      return res.status(404).json({ error: 'Data source not found' });
    }

    // The data is fetched and stored before this answers; the slide images it points at (#940)
    // download in the background, so a slow image host cannot hold the request past a proxy's
    // timeout. images_pending says they are still coming; the card shows the pass running.
    const synced = await syncDataSource(row, true, { imagesInBackground: true });
    res.json({
      status: 'ok',
      last_status: synced.last_status,
      last_error: synced.last_error,
      last_fetched_at: synced.last_fetched_at,
      updated_at: synced.updated_at,
      // Whether this sync changed the data, and so re-rendered the slides bound to it (#790).
      changed: synced.changed === true,
      changed_keys: Array.isArray(synced.changed_keys) ? synced.changed_keys : [],
      // How many slides show a changed field and so reload. 0 = the change is in fields nobody shows.
      slides_updated: Number(synced.slides_updated) || 0,
      images_pending: synced.images_pending === true,
      data: synced.data,
    });
  } catch (err) {
    next(err);
  }
});

// ─── DELETE /api/data-sources/:id (Delete data source) ─────────────────────────
router.delete('/:id', requireWorkspaceWrite, (req, res) => {
  const wsId = req.workspaceId;
  const row = db.prepare('SELECT id, workspace_id, slug FROM data_sources WHERE id = ? AND workspace_id = ?').get(req.params.id, wsId);
  if (!row) {
    return res.status(404).json({ error: 'Data source not found' });
  }
  db.prepare('DELETE FROM data_sources WHERE id = ?').run(row.id);
  auditFromReq(req, 'data_source.delete', { id: row.id, slug: row.slug });
  // The bound widgets now resolve to '' and their rev must move, or every player keeps the
  // deleted source's last values in the year-long immutable render cache.
  bumpDependentWidgets(row, Math.floor(Date.now() / 1000));

  res.json({ success: true, message: 'Data source deleted' });
});

module.exports = router;
