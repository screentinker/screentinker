'use strict';

/*
 * Which widgets a player may hold on disk and play with the server out of reach.
 *
 * Android (SlidePageCache) and the native player (player/slide_cache.py) keep a widget's render page,
 * the fonts it names and its `widget_media`, and play that when the server is gone. That is only
 * correct for a page that needs nothing else: a page that fetches from the internet itself would
 * load and then sit half empty. The server knows which pages those are; the players do not, so it
 * says so per assignment (`widget_offline: true`) and the players follow it. A player that predates
 * the flag keeps its own rule (slides only); a server that predates it sends none.
 *
 *   - slide: self-contained (inline scripts and styles), media listed as widget_media.
 *   - template, kind slide: rendered by the same slide renderer. Its library photos are referenced
 *     by URL exactly like a slide's, so they are listed as widget_media too; package images are
 *     inlined.
 *   - template, kind html: self-contained only when the manifest asks for no network hosts and the
 *     package carries no binary assets (ST.asset(): fetched by the sandboxed frame, never cached).
 *     Image params, package files and ST.data are inlined into the page.
 *   - a template that is not usable renders black: nothing worth holding.
 *   - calendar (#1002): the events are baked into the page, which fetches nothing (lib/calendar-widget.js).
 *
 * Stale data is accepted, as it is for slides: the page shows the values it was rendered with. A
 * data change, a revoke and a re-enable all move the widget's rev (data-sources/service.js
 * bumpDependentWidgets, templates/store.js), so a connected screen never keeps an old page.
 */

const sm = require('./slide-media');

const NONE = Object.freeze({ offline: false, media: null });

/**
 * { offline, media } for one widget row's facts ({ widget_type, config, workspace_id }).
 * `media` is the widget_media list (null = the widget carries none). Never throws.
 */
function offlineOf(db, facts) {
  try {
    if (!facts) return NONE;
    if (facts.widget_type === 'slide') {
      return { offline: true, media: sm.slideMediaFor(db, facts.config, facts.workspace_id) };
    }
    if (facts.widget_type === 'template') return templateOffline(db, facts);
    if (facts.widget_type === 'calendar') return { offline: true, media: null };
  } catch (_) { /* fall through: hold nothing */ }
  return NONE;
}

function templateOffline(db, facts) {
  let cfg = {};
  try { cfg = JSON.parse(facts.config || '{}'); } catch (_) { return NONE; }
  if (!cfg || typeof cfg.template !== 'string') return NONE;
  const store = require('./templates/store');
  const widget = require('./templates/widget');
  const installed = store.getInstalled(cfg.template);
  if (widget.usable(installed)) return NONE;
  const env = store.loadPackage(installed.sha256);
  if (!env || !env.manifest) return NONE;
  if (env.manifest.kind === 'slide') {
    const render = require('./templates/render');
    const values = render.lenientValues(env.manifest, cfg.values, { files: env.files });
    return { offline: true, media: sm.slideMediaFor(db, render.buildSlideConfig(env, values), facts.workspace_id) };
  }
  if (env.manifest.kind === 'html') {
    const pkgLib = require('./templates/package');
    const network = Array.isArray(env.manifest.network) ? env.manifest.network : [];
    const binary = [...env.files.keys()].some(pkgLib.isBinaryAsset);
    return { offline: network.length === 0 && !binary, media: null };
  }
  return NONE;
}

module.exports = { offlineOf };
