'use strict';

/*
 * Two doors.
 *
 *   /api/plugins/holidaytinker/*        the dashboard. Core runs requireAuth + resolveTenancy first;
 *                                       every route here checks the role itself: read = any member,
 *                                       write = workspace editor and up, the Secret Santa draw and
 *                                       "delete all data" = workspace admin.
 *   /api/plugin-kiosk/holidaytinker/*   screens and guests' phones, no login. Core runs the rate
 *                                       limit, the 16 KiB body cap, the LAN fence and authenticate()
 *                                       (index.js: a display or participation code), confirms the
 *                                       workspace still exists, and hands over req.kioskWorkspaceId.
 *                                       A display code reaches only display routes, a participation
 *                                       code only join routes.
 *
 * A tiny router, as in the bundled family-apps: plugins cannot count on `express` resolving from
 * their own folder. A handler returns a JSON body, { status, body, headers }, or { file, type } /
 * { raw, type } for bytes. A handler may be async.
 */

const fs = require('fs');
const M = require('./model');
const A = require('./activities');
const F = require('./feed');
const photos = require('./photos');
const qr = require('./qr');
const integrations = require('./integrations');
const render = require('./render');
const { isClaimCode, isSessionId, sessionKey } = require('./codes');

function makeRouter(routes, { log = () => {} } = {}) {
  const compiled = routes.map(([method, pattern, handler]) => ({ method, handler, parts: pattern.split('/').filter(Boolean) }));
  function send(res, out) {
    if (out && out.file) {
      res.setHeader('Content-Type', out.type || 'application/octet-stream');
      res.setHeader('Cache-Control', out.cache || 'private, max-age=300');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return fs.createReadStream(out.file).on('error', () => { if (!res.headersSent) res.status(404).json({ error: 'Not found' }); else res.end(); }).pipe(res);
    }
    if (out && out.raw !== undefined) {
      res.setHeader('Content-Type', out.type || 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', out.cache || 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.status(out.status || 200).end(out.raw);
    }
    const wrapped = out && out.status && Object.prototype.hasOwnProperty.call(out, 'body');
    if (wrapped && out.headers) for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
    if (!res.getHeader('Cache-Control')) res.setHeader('Cache-Control', 'no-store');
    return res.status(wrapped ? out.status : 200).json(wrapped ? out.body : out);
  }
  function fail(res, e) {
    if (res.headersSent) return;
    if (e instanceof M.HttpError) return res.status(e.status).json({ error: e.message, ...(e.code ? { code: e.code } : {}) });
    log('route error:', e && e.message);
    return res.status(500).json({ error: 'Something went wrong' });
  }
  return function router(req, res, next) {
    const segs = String(req.path || '/').split('/').filter(Boolean);
    let pathMatched = false;
    for (const r of compiled) {
      if (r.parts.length !== segs.length) continue;
      const params = {};
      let ok = true;
      for (let i = 0; i < segs.length; i++) {
        if (r.parts[i].startsWith(':')) {
          try { params[r.parts[i].slice(1)] = decodeURIComponent(segs[i]); } catch { ok = false; break; }
        } else if (r.parts[i] !== segs[i]) { ok = false; break; }
      }
      if (!ok) continue;
      pathMatched = true;
      if (r.method !== req.method) continue;
      try {
        const out = r.handler(req, params, res);
        if (out && typeof out.then === 'function') { out.then((v) => send(res, v), (e) => fail(res, e)); return undefined; }
        return send(res, out);
      } catch (e) { return fail(res, e); }
    }
    if (pathMatched) return res.status(405).json({ error: 'Method not allowed' });
    return next();
  };
}

/* ------------------------------------------------------------------ dashboard */

function dashboardRoutes(ctx) {
  const { svc, access, packs, codes, log } = ctx;
  const read = (req) => {
    if (!req.workspaceId) throw new M.HttpError(400, 'Pick a workspace first');
    if (!access.canRead(req)) throw new M.HttpError(403, 'No access to this workspace');
    return req.workspaceId;
  };
  const write = (req) => { const ws = read(req); if (!access.canWrite(req)) throw new M.HttpError(403, 'Only a workspace editor can change this'); return ws; };
  const admin = (req) => { const ws = read(req); if (!access.canAdmin(req)) throw new M.HttpError(403, 'Only a workspace admin can do this'); return ws; };
  const B = M.bodyOf;
  const exp = (s, id) => svc.findExp(s, id);
  const withExp = (req, p, fn) => { const ws = write(req); svc.store.mutate(ws, (s) => fn(exp(s, p.id), s)); return state(ws, req); };
  const packOf = (e) => packs.get(e.pack) || packs.values().next().value;

  function state(ws, req) {
    const s = svc.store.load(ws);
    svc.pruneGuests(s);
    const t = svc.now();
    return {
      settings: s.settings,
      role: access.canAdmin(req) ? 'admin' : (access.canWrite(req) ? 'editor' : 'viewer'),
      packs: [...packs.values()].map((p) => ({ id: p.id, name: p.name, edition: p.edition, description: p.description, themes: p.themes, scenes: p.scenes,
        timeline: p.timeline, demo: { sequence: p.demo.sequence }, polls: p.polls, trivia_count: p.trivia.length, bingo_count: p.bingo.length, morning: p.morning })),
      experiences: s.experiences.map((e) => {
        const c = access.canWrite(req) ? svc.codesFor(e) : {};
        const x = structuredClone(e);
        delete x.sessions;
        x.polls = x.polls.map((pl) => ({ ...pl, voters: undefined, voted: Object.keys(pl.voters || {}).length }));
        x.bingo = { phrases: e.bingo.phrases, called: e.bingo.called, players: Object.keys(e.bingo.cards).length };
        x.guesswho = { rounds: e.guesswho.rounds, current: e.guesswho.current, revealed: e.guesswho.revealed, guesses: Object.keys(e.guesswho.guesses).length };
        // Secret Santa: who is in it and whether codes were opened. Never the draw.
        x.santa = { participants: e.santa.participants.map((p) => ({ id: p.id, name: p.name, claimed: !!p.claimed_at })), exclusions: e.santa.exclusions, drawn: !!e.santa.assignments, drawn_at: e.santa.drawn_at };
        x.dinner = { ...e.dinner, votes: undefined, yes: Object.values(e.dinner.votes || {}).filter((v) => v === 'yes').length, no: Object.values(e.dinner.votes || {}).filter((v) => v === 'no').length };
        if (x.trivia.session) x.trivia.session = { ...F.display(s, e, packOf(e), t).trivia, players: Object.keys(e.sessions || {}).length };
        x.now = F.nowShowing(e, t);
        // Removal records are bookkeeping: the dashboard needs only how many there are.
        x.mem_tombstones = { removed: (e.mem_tombstones || []).filter((z) => z.kind === 'removed').length, withdrawn: (e.mem_tombstones || []).filter((z) => z.kind === 'withdrawn').length };
        x.mem_shown = F.memoryPage(e, null, 1).page.total;
        x.offset_min = M.offsetMinutes(e.timezone, t);
        Object.assign(x, c);
        return x;
      }),
      // Viewers see what the screens may show: approved items, a guest's nickname only when they agreed.
      messages: s.messages.filter((m) => access.canWrite(req) || m.status === 'approved')
        .map((m) => ({ id: m.id, exp: m.exp, text: m.text, nick: access.canWrite(req) || m.source !== 'guest' || m.attributed ? m.nick : '', attributed: m.attributed, keep: !!m.keep, status: m.status, source: m.source, created_at: m.created_at })),
      photos: s.photos.filter((p) => access.canWrite(req) || p.status === 'approved').map((p) => ({ id: p.id, exp: p.exp, caption: p.caption, nick: p.nick, year: p.year, memory: p.memory, width: p.width, height: p.height, bytes: p.bytes, status: p.status, created_at: p.created_at })),
      photo_usage: svc.photoUsage(s),
      audit: s.audit.slice(-60).reverse(),
      capabilities: { photos: photos.available(), qr: qr.available() },
      limits: M.LIMITS,
      server_now: t,
    };
  }

  return makeRouter([
    ['GET', '/state', (req) => state(read(req), req)],
    ['PUT', '/settings', (req) => { const ws = write(req); svc.store.mutate(ws, (s) => { const b = B(req); if (b.setup_done !== undefined) s.settings.setup_done = M.cleanBool(b.setup_done, 'setup done'); }); return state(ws, req); }],
    ['POST', '/setup', (req) => { const ws = write(req); const id = svc.setup(ws, B(req)); return { status: 201, body: { id, state: state(ws, req) } }; }],

    // Experiences
    ['POST', '/experiences', (req) => { const ws = write(req); const id = svc.createExperience(ws, B(req)); return { status: 201, body: { id, state: state(ws, req) } }; }],
    ['PATCH', '/experiences/:id', (req, p) => { const ws = write(req); svc.updateExperience(ws, p.id, B(req)); return state(ws, req); }],
    ['DELETE', '/experiences/:id', async (req, p) => { const ws = write(req); await svc.deleteExperience(ws, p.id); return state(ws, req); }],
    ['POST', '/experiences/:id/duplicate', (req, p) => { const ws = write(req); const id = svc.duplicateExperience(ws, p.id); return { status: 201, body: { id, state: state(ws, req) } }; }],
    ['POST', '/experiences/:id/rotate', (req, p) => { const ws = write(req); svc.rotateCodes(ws, p.id, B(req).which || 'join'); return state(ws, req); }],
    ['POST', '/experiences/:id/override', (req, p) => { const ws = write(req); const b = B(req); svc.setOverride(ws, p.id, b.clear ? null : b); return state(ws, req); }],
    ['POST', '/experiences/:id/morning/replay', (req, p) => { const ws = write(req); svc.replayMorning(ws, p.id); return state(ws, req); }],
    ['POST', '/experiences/:id/dinner', (req, p) => { const ws = write(req); svc.setDinner(ws, p.id, B(req).state); return state(ws, req); }],
    ['POST', '/experiences/:id/demo', (req, p) => { const ws = write(req); svc.demoControl(ws, p.id, B(req).action); return state(ws, req); }],
    ['POST', '/experiences/:id/demo-data', (req, p) => { const ws = write(req); if (B(req).clear) svc.clearDemo(ws, p.id); else svc.loadDemo(ws, p.id); return state(ws, req); }],
    ['GET', '/experiences/:id/qr.svg', (req, p) => {
      const ws = write(req);
      const e = exp(svc.store.load(ws), p.id);
      const url = svc.codesFor(e).join_url;
      const s = url ? qr.svg(url) : '';
      if (!s) throw M.notFound('QR code');
      return { raw: s, type: 'image/svg+xml' };
    }],

    // Preview: the same page a screen renders, with this experience's data handed over instead of
    // fetched. Approved content only, and photos as small data: copies (the frame cannot fetch).
    ['POST', '/experiences/:id/preview', async (req, p) => {
      const ws = write(req);
      const s = svc.store.load(ws);
      const e = exp(s, p.id);
      const b = B(req);
      const type = render.WIDGETS.some((w) => w.type === b.widget) ? b.widget : 'holidaytinker-experience';
      const pack = packOf(e);
      const snap = F.display(s, e, pack, svc.now(), svc.codesFor);
      snap.photos = snap.photos.slice(-8);
      for (const ph of snap.photos) {
        const file = svc.store.photoPath(ws, ph.id, 'thumb');
        try { ph.src = 'data:image/jpeg;base64,' + (await fs.promises.readFile(file)).toString('base64'); } catch { /* shown as an empty frame */ }
      }
      const cfg = { display_code: svc.codesFor(e).display_code, theme: b.theme || 'inherit', quality: b.quality || 'inherit', reduced_motion: b.reduced_motion === true, sections: typeof b.sections === 'string' ? b.sections : '' };
      if (b.scene && b.scene !== 'auto') cfg.scene = String(b.scene);
      // Preview only. No audio or arbitrary content URLs are accepted from the designer.
      if (b.mantel && typeof b.mantel === 'object') {
        cfg.use_mantel = false;
        cfg.sock_count = b.mantel.count;
        cfg.stitch = b.mantel.stitch;
        cfg.intensity = b.mantel.intensity;
        cfg.caption = b.mantel.caption !== false;
      }
      const html = render.renderPage({
        type, config: cfg, svc, codes, packs,
        ctx: { escapeHtml: ctx.escapeHtml, workspaceId: ws, now: new Date(svc.now()), interpolate: (x) => String(x || ''), resolveImage: () => null },
        opts: { snapshot: snap, scene: cfg.scene && type === 'holidaytinker-experience' ? cfg.scene : undefined },
      });
      const join = svc.codesFor(e).join_url;
      return { html: html.replace('var HT_CFG={', `var HT_CFG={"qr_data":${render.scriptJson(join ? qr.dataUri(join) : '')},`) };
    }],

    // Messages and moderation
    ['POST', '/experiences/:id/messages', (req, p) => { const ws = write(req); svc.addAdminMessage(ws, p.id, B(req)); return { status: 201, body: state(ws, req) }; }],
    ['POST', '/moderation', async (req) => { const ws = write(req); await svc.moderate(ws, B(req)); return state(ws, req); }],

    // Photos
    ['POST', '/experiences/:id/photos', async (req, p) => {
      const ws = write(req);
      const b = B(req);
      exp(svc.store.load(ws), p.id);   // 404 before any work
      const buf = photos.decodeBase64(b.data);
      const dir = svc.store.ensurePhotoDir(ws);
      const rec = await photos.ingest(buf, dir);
      try { svc.addPhotoRecord(ws, p.id, rec, b); } catch (e) { await svc.store.removePhotoFiles(ws, rec.id); throw e; }
      return { status: 201, body: state(ws, req) };
    }],
    ['PATCH', '/photos/:pid', (req, p) => { const ws = write(req); svc.updatePhoto(ws, p.pid, B(req)); return state(ws, req); }],
    ['GET', '/photos/:pid/:variant', (req, p) => {
      const ws = read(req);
      const s = svc.store.load(ws);
      // Viewers see approved photos only; editors and admins see the moderation queue.
      const ph = s.photos.find((x) => x.id === p.pid && (access.canWrite(req) || x.status === 'approved'));
      const file = ph ? svc.store.photoPath(ws, ph.id, p.variant) : null;
      if (!file) throw M.notFound('Photo');
      return { file, type: 'image/jpeg', cache: 'private, max-age=600' };
    }],

    // Games
    ['PUT', '/experiences/:id/activity', (req, p) => withExp(req, p, (e) => {
      const b = B(req);
      const kind = M.cleanEnum(b.kind, M.ACTIVITIES, 'activity');
      let pollId = null;
      if (kind === 'poll') {
        const pl = e.polls.find((x) => x.id === b.poll_id) || e.polls.find((x) => x.open);
        if (!pl) throw M.conflict('open a poll first');
        pollId = pl.id;
      }
      e.activity = { kind, poll_id: pollId };
    })],
    ['PUT', '/experiences/:id/trivia', (req, p) => withExp(req, p, (e) => { const b = B(req); A.setCustomTrivia(e, b.custom || [], b.use_builtin); })],
    ['POST', '/experiences/:id/trivia', (req, p) => withExp(req, p, (e) => { A.triviaControl(e, packOf(e), B(req)); if (B(req).action === 'start') e.activity = { kind: 'trivia', poll_id: null }; })],
    ['POST', '/experiences/:id/polls', (req, p) => withExp(req, p, (e) => { A.addPoll(e, B(req)); })],
    ['PATCH', '/experiences/:id/polls/:pid', (req, p) => withExp(req, p, (e) => {
      const i = e.polls.findIndex((x) => x.id === p.pid);
      if (i < 0) throw M.notFound('Poll');
      const b = B(req);
      if (b.q !== undefined || b.options !== undefined) e.polls[i] = A.cleanPoll({ q: b.q === undefined ? e.polls[i].q : b.q, options: b.options === undefined ? e.polls[i].options : b.options }, e.polls[i]);
      if (b.open !== undefined) e.polls[i].open = M.cleanBool(b.open, 'open');
      if (b.reset) { e.polls[i].counts = e.polls[i].options.map(() => 0); e.polls[i].voters = {}; }
    })],
    ['DELETE', '/experiences/:id/polls/:pid', (req, p) => withExp(req, p, (e) => {
      if (!e.polls.some((x) => x.id === p.pid)) throw M.notFound('Poll');
      e.polls = e.polls.filter((x) => x.id !== p.pid);
      if (e.activity.poll_id === p.pid) e.activity = { kind: 'none', poll_id: null };
    })],
    ['PUT', '/experiences/:id/roulette', (req, p) => withExp(req, p, (e) => { A.setRouletteNames(e, B(req).names); })],
    ['POST', '/experiences/:id/roulette', (req, p) => withExp(req, p, (e) => { A.rouletteControl(e, B(req)); e.activity = { kind: 'roulette', poll_id: null }; })],
    ['PUT', '/experiences/:id/bingo', (req, p) => withExp(req, p, (e) => { const b = B(req); A.setBingoPhrases(e, b.default ? null : b.phrases, packOf(e)); })],
    ['POST', '/experiences/:id/bingo', (req, p) => withExp(req, p, (e) => { A.bingoControl(e, B(req)); })],
    ['GET', '/experiences/:id/bingo/printable', (req, p) => {
      const ws = write(req);
      const e = exp(svc.store.load(ws), p.id);
      const n = M.cleanInt(Number(req.query && req.query.n) || 6, 1, 40, 'cards');
      return integrations.printableBingo(e, n, ctx.escapeHtml);
    }],
    ['PUT', '/experiences/:id/guesswho', (req, p) => withExp(req, p, (e, s) => {
      const ids = s.photos.filter((x) => x.exp === e.id && x.status === 'approved').map((x) => x.id);
      A.setGuessRounds(e, B(req).rounds, ids);
    })],
    ['POST', '/experiences/:id/guesswho', (req, p) => withExp(req, p, (e) => { A.guessControl(e, B(req)); e.activity = { kind: 'guesswho', poll_id: null }; })],
    ['PUT', '/experiences/:id/santa', (req, p) => withExp(req, p, (e) => { A.setSanta(e, B(req)); })],
    // The draw answers with each person's claim code ONCE. Workspace admins only.
    ['POST', '/experiences/:id/santa/draw', (req, p) => {
      const ws = admin(req);
      const codesOut = svc.store.mutate(ws, (s) => { const e = exp(s, p.id); const c = A.drawSanta(e); svc.audit(s, 'santa.draw', e.id, String(c.length)); return c; });
      return { status: 201, body: { codes: codesOut, state: state(ws, req) } };
    }],
    ['POST', '/experiences/:id/santa/reset', (req, p) => withExp(req, p, (e) => { const s2 = e.santa; s2.assignments = null; s2.drawn_at = null; for (const x of s2.participants) { x.claim_hash = null; x.claimed_at = null; } })],

    // Memories
    ['POST', '/experiences/:id/memories', (req, p) => { const ws = write(req); svc.memoryAdd(ws, p.id, B(req)); return { status: 201, body: state(ws, req) }; }],
    ['POST', '/experiences/:id/memories/from-messages', (req, p) => { const ws = write(req); const n = svc.memoryFromMessages(ws, p.id, B(req).year); return { added: n, state: state(ws, req) }; }],
    ['DELETE', '/experiences/:id/memories/:mid', (req, p) => { const ws = write(req); svc.memoryDelete(ws, p.id, p.mid); return state(ws, req); }],
    ['POST', '/experiences/:id/memories/import-timetinker', (req, p) => {
      const ws = write(req);
      const b = B(req);
      const out = svc.store.mutate(ws, (s) => integrations.importTimeTinker(svc, s, exp(s, p.id), b.archive, { year_from: b.year_from, include_removed: b.include_removed === true }));
      return { ...out, state: state(ws, req) };
    }],
    // Reconcile with a fresh archive: a preview unless apply is true. Removes only what the file states.
    ['POST', '/experiences/:id/memories/reconcile-timetinker', (req, p) => {
      const ws = write(req);
      const b = B(req);
      const out = svc.store.mutate(ws, (s) => integrations.reconcileTimeTinker(svc, s, exp(s, p.id), b.archive, { apply: b.apply === true }));
      return { ...out, state: state(ws, req) };
    }],
    ['DELETE', '/experiences/:id/memories/imports/:bid', (req, p) => {
      const ws = write(req);
      const n = svc.store.mutate(ws, (s) => integrations.removeImported(svc, s, exp(s, p.id), { batch: M.cleanId(p.bid, 'Import') }));
      return { removed: n, state: state(ws, req) };
    }],
    ['DELETE', '/experiences/:id/legacy-memories', (req, p) => {
      const ws = write(req);
      const n = svc.store.mutate(ws, (s) => integrations.removeImported(svc, s, exp(s, p.id), { legacy: true }));
      return { removed: n, state: state(ws, req) };
    }],

    // Backup and data
    ['GET', '/export', (req) => ({ status: 200, headers: { 'Content-Disposition': 'attachment; filename="holidaytinker-backup.json"' }, body: svc.exportWorkspace(write(req)) })],
    // Merging a backup adds experiences (editors); replacing deletes everything first (admins only).
    ['POST', '/import', async (req) => {
      const b = B(req);
      const ws = b.replace === true ? admin(req) : write(req);
      let gone = [];
      const added = svc.importWorkspace(ws, b.backup, { replace: b.replace === true, onRemovedPhotos: (ids) => { gone = ids; } });
      for (const id of gone) await svc.store.removePhotoFiles(ws, id);
      return { added, state: state(ws, req) };
    }],
    ['GET', '/experiences/:id/export', (req, p) => {
      const ws = write(req);
      const doc = svc.exportWorkspace(ws);
      const keep = doc.experiences.filter((e) => e.id === p.id);
      if (!keep.length) throw M.notFound('Experience');
      return { status: 200, headers: { 'Content-Disposition': 'attachment; filename="holidaytinker-experience.json"' }, body: { ...doc, experiences: keep, messages: doc.messages.filter((m) => m.exp === p.id), photos: doc.photos.filter((x) => x.exp === p.id) } };
    }],
    ['DELETE', '/data', async (req) => { const ws = admin(req); await svc.deleteAllData(ws); return state(ws, req); }],
  ], { log });
}

/* ------------------------------------------------------------------ kiosk door */

function kioskRoutes(ctx) {
  const { svc, packs } = ctx;
  const B = M.bodyOf;
  const who = (req, purpose) => {
    const k = req._holidaytinker;
    if (!k || k.purpose !== purpose) throw new M.HttpError(403, 'This code cannot do that');
    return k;
  };
  const sid = (v) => { if (!isSessionId(v)) throw M.bad('reload the page and try again'); return v; };
  const packOf = (e) => packs.get(e.pack) || packs.values().next().value;
  const liveExp = (s, id) => {
    const e = s.experiences.find((x) => x.id === id);
    if (!e || !e.enabled) throw new M.HttpError(410, 'This experience is not available');
    return e;
  };
  const guestWrite = (req, fn) => {
    const k = who(req, 'join');
    return svc.store.mutate(req.kioskWorkspaceId, (s) => {
      const e = liveExp(s, k.expId);
      if (!e.guests.enabled) throw new M.HttpError(403, 'Guest participation is switched off');
      return fn(e, s);
    });
  };

  return makeRouter([
    // Screens
    ['GET', '/display', (req) => {
      const k = who(req, 'display');
      const s = svc.store.load(req.kioskWorkspaceId);
      const e = liveExp(s, k.expId);
      return F.display(s, e, packOf(e), svc.now(), svc.codesFor, { memAfter: req.query && typeof req.query.mem_after === 'string' ? req.query.mem_after : null });
    }],
    // A photo: approved, of this experience. Either code may load it (both kinds of page show photos).
    ['GET', '/photo/:pid', (req, p) => {
      const k = req._holidaytinker;
      if (!k) throw new M.HttpError(403, 'No code');
      const ws = req.kioskWorkspaceId;
      const s = svc.store.load(ws);
      liveExp(s, k.expId);
      const ph = s.photos.find((x) => x.id === p.pid && x.exp === k.expId && x.status === 'approved');
      const variant = req.query && req.query.v === 'thumb' ? 'thumb' : 'display';
      const file = ph ? svc.store.photoPath(ws, ph.id, variant) : null;
      if (!file) throw M.notFound('Photo');
      return { file, type: 'image/jpeg', cache: 'private, max-age=300' };
    }],
    ['GET', '/qr.svg', (req) => {
      const k = req._holidaytinker;
      if (!k) throw new M.HttpError(403, 'No code');
      const s = svc.store.load(req.kioskWorkspaceId);
      const e = liveExp(s, k.expId);
      const url = e.guests.enabled ? svc.codesFor(e).join_url : '';
      const svg = url ? qr.svg(url) : '';
      if (!svg) throw M.notFound('QR code');
      return { raw: svg, type: 'image/svg+xml', cache: 'no-cache' };
    }],

    // Phones
    ['GET', '/join', (req) => {
      const k = who(req, 'join');
      const s = svc.store.load(req.kioskWorkspaceId);
      const e = liveExp(s, k.expId);
      return F.join(s, e, packOf(e), svc.now());
    }],
    ['POST', '/join/message', (req) => {
      const k = who(req, 'join');
      const b = B(req);
      return { status: 201, body: svc.guestMessage(req.kioskWorkspaceId, k.expId, sid(b.sid), b) };
    }],
    ['POST', '/join/trivia', (req) => guestWrite(req, (e) => { const b = B(req); A.triviaAnswer(e, sessionKey(e.id, sid(b.sid)), b); return { ok: true }; })],
    ['POST', '/join/poll', (req) => guestWrite(req, (e) => { const b = B(req); A.pollVote(e, sessionKey(e.id, sid(b.sid)), b); return { ok: true }; })],
    ['POST', '/join/bingo', (req) => guestWrite(req, (e) => {
      if (e.activity.kind !== 'bingo') throw M.conflict('bingo is not being played right now');
      const b = B(req);
      return { cells: A.bingoCard(e, sessionKey(e.id, sid(b.sid))) };
    })],
    ['POST', '/join/guess', (req) => guestWrite(req, (e) => { const b = B(req); A.guess(e, sessionKey(e.id, sid(b.sid)), b); return { ok: true }; })],
    ['POST', '/join/dinner', (req) => guestWrite(req, (e) => {
      const b = B(req);
      if (!e.dinner.poll) throw M.conflict('the meal poll is off');
      const v = M.cleanEnum(b.vote, ['yes', 'no'], 'answer');
      e.dinner.votes = e.dinner.votes || {};
      e.dinner.votes[sessionKey(e.id, sid(b.sid))] = v;
      const keys = Object.keys(e.dinner.votes);
      if (keys.length > M.LIMITS.sessions) delete e.dinner.votes[keys[0]];
      return { ok: true };
    })],
    // Secret Santa: the claim code is the secret; the participation code is the fence ticket.
    ['POST', '/join/santa', (req) => guestWrite(req, (e) => {
      const code = typeof B(req).code === 'string' ? B(req).code.trim() : '';
      if (!isClaimCode(code)) throw new M.HttpError(404, 'That Secret Santa code is not valid');
      return A.claimSanta(e, code);
    })],
  ], { log: ctx.log });
}

module.exports = { dashboardRoutes, kioskRoutes, makeRouter };
