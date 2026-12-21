'use strict';

/*
 * HolidayTinker: make every celebration a little more memorable.
 *
 * Seasonal experiences for household TVs, signage and video walls, as an optional ScreenTinker
 * plugin. Christmas 2026 is the first experience pack (packs/christmas, declarative JSON only).
 *
 * This file is the ONLY place that knows about the ScreenTinker plugin API. lib/ is plain Node:
 *
 *   storage      lib/storage.js       one JSON document per workspace in api.dataDir(), never the main database
 *   logic        lib/service.js       experiences, moderation, photos, overrides, demo, memories, backup
 *                lib/activities.js    trivia, polls, roulette, bingo, Guess Who, Secret Santa
 *   time         lib/timeline.js      the schedule, countdowns, recurrence, demo clock (shared with screens)
 *   what shows   lib/feed.js          the ONE filter of what a screen or phone receives
 *   screens      lib/render.js        widget pages; lib/client/*.js is the ES5 scene engine they run
 *   doors        lib/routes.js        dashboard API and the fenced kiosk door (screens, phones)
 *   packs        lib/pack-loader.js   validated, frozen, code-free experience packs
 *
 * Off unless PLUGINS_ENABLED=true AND this plugin is enabled (P1). No server egress. Optional external
 * radio and the NORAD website connect from the player only when explicitly enabled.
 */

const path = require('path');
const M = require('./lib/model');
const { createStore } = require('./lib/storage');
const { loadPacks } = require('./lib/pack-loader');
const codesLib = require('./lib/codes');
const { createService, emptyState, normalise } = require('./lib/service');
const { dashboardRoutes, kioskRoutes } = require('./lib/routes');
const render = require('./lib/render');

// Test hooks: HOLIDAYTINKER_POLL_MS shortens how often screens poll, HOLIDAYTINKER_SWEEP_MS the
// first orphan sweep. Production: screens poll every 20 s (4 s during a demo or a game round).
const POLL_MS = Number(process.env.HOLIDAYTINKER_POLL_MS) || undefined;
const SWEEP_FIRST_MS = Number(process.env.HOLIDAYTINKER_SWEEP_MS) || 45 * 1000;
const SWEEP_EVERY_MS = 6 * 60 * 60 * 1000;
const PRUNE_EVERY_MS = 60 * 60 * 1000;

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function activate(api) {
  const log = (...a) => api.log(...a);
  const packs = loadPacks(path.join(__dirname, 'packs'), { log });
  if (!packs.size) log('no experience pack could be loaded; widgets will say so');
  const store = createStore(() => api.dataDir(), { log, emptyState, normalise });
  let codes = null;
  const lazyCodes = () => { if (!codes) codes = codesLib.createCodes(codesLib.loadOrCreateSecret(api.dataDir())); return codes; };
  // Codes are created on first use, so activate() never touches the disk.
  const codesProxy = {
    make: (...a) => lazyCodes().make(...a),
    parse: (...a) => lazyCodes().parse(...a),
    verify: (...a) => lazyCodes().verify(...a),
  };
  const svc = createService({ store, packs, codes: codesProxy, log });
  const ctx = { svc, packs, codes: codesProxy, access: api.access, log, escapeHtml };

  api.registerRouter(dashboardRoutes(ctx));

  api.registerKioskRouter({
    router: kioskRoutes(ctx),
    // A display code (screens, in a widget's settings) or a participation code (the QR a phone
    // scans). Header from pages on this origin; ?k= for a screen's simple GET or <img>.
    authenticate(req) {
      const raw = req.headers['x-holidaytinker-key'] || (req.query && req.query.k);
      const parsed = codesProxy.parse(typeof raw === 'string' ? raw : '');
      if (!parsed) return null;
      const ws = store.workspaceOfExperience(parsed.expId);
      if (!ws) return null;
      let e;
      try { e = store.live(ws).experiences.find((x) => x.id === parsed.expId); } catch { return null; }
      if (!e || !codesProxy.verify(parsed, parsed.purpose === 'display' ? e.codes.display : e.codes.join)) return null;
      req._holidaytinker = { expId: e.id, purpose: parsed.purpose };
      return ws;
    },
    trustedNetworks() {
      const v = (api.getSettings() || {}).kiosk_networks;
      return typeof v === 'string' && v.trim() ? v : null;
    },
  });

  for (const w of render.WIDGETS) {
    api.registerWidget({
      type: w.type, label: w.label, icon: w.icon, fields: w.fields,
      playlistAudio: (config) => render.playlistAudio(w.type, config),
      render(config, rctx) {
        return render.renderPage({ type: w.type, config, ctx: rctx, svc, codes: codesProxy, packs, opts: { pollMs: POLL_MS, livePollMs: POLL_MS } });
      },
    });
  }

  api.on('workspace.deleted', ({ workspace_id: id }) => {
    try { store.deleteWorkspace(id); } catch (e) { log('workspace cleanup failed:', e && e.message); }
  });

  // Background work starts after activate() returns (it must be synchronous).
  const sweep = () => {
    try {
      const n = store.sweep((id) => api.workspaceExists(id));
      if (n) log(`removed the HolidayTinker data of ${n} deleted workspace(s)`);
    } catch (e) { log('sweep failed:', e && e.message); }
  };
  const s1 = setTimeout(() => {
    try { const n = store.sweepTemps(); if (n) log(`removed ${n} leftover temporary file(s)`); } catch (e) { log('cleanup failed:', e && e.message); }
    sweep();
  }, SWEEP_FIRST_MS);
  if (s1.unref) s1.unref();
  const s2 = setInterval(sweep, SWEEP_EVERY_MS);
  if (s2.unref) s2.unref();
  // Guest messages past their retention period are removed even when nobody opens the dashboard.
  const prune = setInterval(() => {
    for (const ws of store.workspaces()) {
      try { if (svc.pruneGuests(store.load(ws)) > 0) store.mutate(ws, (s) => svc.pruneGuests(s)); } catch (e) { log('prune failed:', e && e.message); }
    }
  }, PRUNE_EVERY_MS);
  if (prune.unref) prune.unref();

  api.onShutdown(() => {
    clearTimeout(s1); clearInterval(s2); clearInterval(prune);
    return store.close();
  });
}

module.exports = { activate, _internal: { M } };
