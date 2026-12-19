'use strict';

/*
 * TimeTinker: a digital time capsule for ScreenTinker. Capture today. Discover tomorrow.
 *
 * This file is the ONLY place that knows about ScreenTinker. Everything in lib/ is plain Node
 * (business logic, storage, scheduling, rendering), so TimeTinker can become its own app later.
 *
 *   storage    lib/db.js         its own SQLite file in api.dataDir(), never the main database
 *   logic      lib/service.js    campaigns, questions, submissions, moderation, capsules,
 *                                predictions, votes, challenge coins, audit
 *   time       lib/scheduler.js  seal / reveal / archive / retention, idempotent, restart-safe
 *   screens    lib/render.js     six widget types; pages carry no entry text (lib/feed.js decides)
 *   doors      lib/routes.js     dashboard API (requireAuth + resolveTenancy by core) and the fenced
 *                                kiosk door for phones and screens
 *
 * Off unless PLUGINS_ENABLED=true AND this plugin is enabled (P1). See docs/ for the architecture
 * decision record, operator, participant and privacy guides.
 */

const db = require('./lib/db');
const tokens = require('./lib/tokens');
const { createService } = require('./lib/service');
const { createScheduler } = require('./lib/scheduler');
const { dashboardRoutes, kioskRoutes } = require('./lib/routes');
const render = require('./lib/render');
const path = require('path');
const { createSnapshotter } = require('./lib/snapshot');

// Test hooks: TIMETINKER_TICK_MS shortens the scheduler interval, TIMETINKER_SWEEP_MS the first
// orphan sweep. Production defaults: a tick every 15 s, a sweep 30 s after boot then every 6 h.
const TICK_MS = Math.max(Number(process.env.TIMETINKER_TICK_MS) || 15000, 200);
const SWEEP_FIRST_MS = Number(process.env.TIMETINKER_SWEEP_MS) || 30 * 1000;
const SWEEP_EVERY_MS = 6 * 60 * 60 * 1000;
// Test hook: how often a screen polls its feed (production: 30 s, set in lib/render.js).
// Test hook: snapshot period (production: daily).
const SNAPSHOT_EVERY_MS = Number(process.env.TIMETINKER_SNAPSHOT_EVERY_MS) || undefined;
const WIDGET_OPTS = Object.freeze({ pollMs: Number(process.env.TIMETINKER_WIDGET_POLL_MS) || undefined });

function activate(api) {
  const dir = api.dataDir();
  const log = (...a) => api.log(...a);
  const handle = db.open(dir);
  const secret = tokens.loadOrCreateSecret(dir);
  const svc = createService({ db: handle, secret, log });
  const scheduler = createScheduler(svc, { log });
  // Daily snapshot in a worker thread with its own connection (never VACUUM on the main thread).
  const snapshots = createSnapshotter({ dbPath: path.join(dir, db.DB_FILE), dir, driverPath: db.driverPath(), log, everyMs: SNAPSHOT_EVERY_MS });
  svc.maintenanceStatus = () => snapshots.status();

  api.registerRouter(dashboardRoutes(svc, api.access, { log }));

  api.registerKioskRouter({
    router: kioskRoutes(svc, { log }),
    // The credential is a campaign code: a submission code (QR on a poster or screen) or a display
    // code (in a widget). Header for pages on this origin; ?k= for a screen's simple GET.
    authenticate(req) {
      const raw = req.headers['x-timetinker-key'] || (req.query && req.query.k);
      const code = typeof raw === 'string' ? raw.trim() : '';
      const parsed = svc.codes.parse(code);
      if (!parsed) return null;
      const c = svc.campaignForCode(code, parsed.purpose);
      if (!c) return null;
      req._timetinker = { campaign: { id: c.id, workspace_id: c.workspace_id }, purpose: parsed.purpose };
      return c.workspace_id;
    },
    trustedNetworks() {
      const v = (api.getSettings() || {}).kiosk_networks;
      return typeof v === 'string' && v.trim() ? v : null;
    },
  });

  for (const w of render.WIDGETS) {
    api.registerWidget({
      type: w.type, label: w.label, icon: w.icon, fields: w.fields,
      render(config, ctx) { return render.renderWidget(w.type, config, ctx, svc, WIDGET_OPTS); },
    });
  }

  api.on('workspace.deleted', ({ workspace_id: id }) => {
    try { svc.deleteWorkspace(id); } catch (e) { log('workspace cleanup failed:', e && e.message); }
  });

  // Background work starts after activate() returns (it must be synchronous).
  const tick = () => {
    scheduler.safeTick();
    try { snapshots.maybeRun(); } catch (e) { log('snapshot scheduling failed:', e && e.message); }
  };
  const first = setTimeout(tick, 500);
  if (first.unref) first.unref();
  const every = setInterval(tick, TICK_MS);
  if (every.unref) every.unref();

  const sweep = () => {
    try {
      const n = svc.sweep((id) => api.workspaceExists(id));
      if (n) log(`removed the TimeTinker data of ${n} deleted workspace(s)`);
    } catch (e) { log('sweep failed:', e && e.message); }
  };
  const s1 = setTimeout(sweep, SWEEP_FIRST_MS);
  if (s1.unref) s1.unref();
  const s2 = setInterval(sweep, SWEEP_EVERY_MS);
  if (s2.unref) s2.unref();

  api.onShutdown(async () => {
    clearTimeout(first); clearInterval(every); clearTimeout(s1); clearInterval(s2);
    await snapshots.stop();
    try { handle.close(); } catch { /* already closed */ }
  });
}

module.exports = { activate };
