'use strict';

/*
 * #1069: dashboard pages an operator can hide on their instance, one switch each (ST_HIDE_*), in the
 * same shape as ST_HIDE_SPONSOR. Read once at boot into config (config.js), surfaced to the dashboard
 * in GET /api/auth/me as `hidden_pages` (the nav and the router read it, frontend/js/lib/hidden-pages.js),
 * and enforced here for the APIs that belong to a page and nothing else.
 *
 * What hiding does NOT touch, on purpose: anything a SCREEN uses. A wall keeps playing, a kiosk page
 * keeps rendering (/api/kiosk/:id/render), and the rows stay in the database, so turning a switch
 * off brings the page back with everything it had.
 *
 * The page ids are the dashboard's own nav ids (data-view in frontend/index.html), so the client
 * needs no second table.
 */

// Required lazily: config.js itself calls fromEnv() below while it is still being built.
const liveConfig = () => require('../config');

// page id -> config key. config.js reads the env vars named in ENV.
const PAGES = {
  mixer: 'hideMixer',
  walls: 'hideWalls',
  queue: 'hideQueue',
  curbside: 'hideCurbside',
  kiosk: 'hideKiosk',
  'qr-codes': 'hideQrCodes',
};

const ENV = {
  hideMixer: 'ST_HIDE_MIXER',
  hideWalls: 'ST_HIDE_WALLS',
  hideQueue: 'ST_HIDE_QUEUE',
  hideCurbside: 'ST_HIDE_CURBSIDE',
  hideKiosk: 'ST_HIDE_KIOSK',
  hideQrCodes: 'ST_HIDE_QR_CODES',
};

/** The same truthy spellings ST_HIDE_SPONSOR accepts. */
function envFlag(value) {
  return ['1', 'true', 'yes'].includes(String(value || '').toLowerCase());
}

/** { hideMixer: bool, ... } from an environment, for config.js. */
function fromEnv(env) {
  const out = {};
  for (const [key, name] of Object.entries(ENV)) out[key] = envFlag(env[name]);
  return out;
}

/** The page ids hidden on this instance, for /me. Empty on a default install. */
function hiddenPages(cfg = liveConfig()) {
  return Object.keys(PAGES).filter((page) => !!cfg[PAGES[page]]);
}

/** The mixer is offered only on self-hosted instances, and not when ST_HIDE_MIXER is set. */
function mixerAvailable(cfg = liveConfig()) {
  return !!cfg.selfHosted && !cfg.hideMixer;
}

/*
 * Router middleware: while the switch is on, every request answers exactly what an unknown /api/
 * path answers (server.js's catch-all), so a hidden feature cannot be told apart from an absent one.
 * `except(req)` lets a request through anyway (the kiosk render that screens use).
 */
function unlessHidden(configKey, except) {
  if (!Object.values(PAGES).includes(configKey)) throw new Error(`unknown hidden-page key: ${configKey}`);
  return (req, res, next) => {
    if (!liveConfig()[configKey] || (except && except(req))) return next();
    res.status(404).json({ error: 'Not found' });
  };
}

/** GET or HEAD /<id>/render, relative to the kiosk mount: the page a screen plays. Never hidden. */
function isKioskRender(req) {
  return (req.method === 'GET' || req.method === 'HEAD') && /^\/[^/]+\/render\/?$/.test(req.path);
}

/*
 * The gate server.js puts FIRST on a mount from config/api-surface.js that has `hiddenBy`, before
 * auth and resolveTenancy. resolveTenancy forwards a write on a copied workspace to the primary
 * (lib/replica-proxy.js), so a gate inside the router alone let a replica with the switch on pass a
 * hidden feature's write to a primary without it. Returns null for a mount nothing hides.
 */
function mountGate(entry) {
  if (!entry || !entry.hiddenBy) return null;
  return unlessHidden(entry.hiddenBy, entry.renderBypass ? isKioskRender : undefined);
}

module.exports = { PAGES, ENV, envFlag, fromEnv, hiddenPages, mixerAvailable, unlessHidden, isKioskRender, mountGate };
