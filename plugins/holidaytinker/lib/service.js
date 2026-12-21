'use strict';

/*
 * Experiences, settings, moderation, photos, overrides, the demo, memories, backup. Business logic
 * over the store; no HTTP. The workspace is always the one core handed the route (req.workspaceId
 * or req.kioskWorkspaceId), never one a request names.
 *
 * State of one workspace (bounded throughout by model.LIMITS):
 *   { v, ws, settings, experiences: [...], messages: [...], photos: [...], audit: [...] }
 * Messages and photos carry the experience id they belong to. An experience holds its own games
 * (lib/activities.js), its timeline, overrides and demo clock.
 */

const crypto = require('crypto');
const M = require('./model');
const T = require('./timeline');
const A = require('./activities');
const integrations = require('./integrations');
const { sessionKey } = require('./codes');

const L = M.LIMITS;
const DAY = 86400000;

function emptyState(ws) {
  return { v: 1, ws: ws || null, settings: { setup_done: false }, experiences: [], messages: [], photos: [], audit: [] };
}

function normalise(s) {
  for (const k of ['experiences', 'messages', 'photos', 'audit']) if (!Array.isArray(s[k])) s[k] = [];
  if (!s.settings || typeof s.settings !== 'object') s.settings = { setup_done: false };
  // Experiences saved by an older build get any fields added since.
  s.experiences = s.experiences.map((e) => ({ ...A.emptyActivities(), ...e }));
  for (const e of s.experiences) {
    if (!Array.isArray(e.memories)) e.memories = [];
    if (!Array.isArray(e.mem_imports)) e.mem_imports = [];
    if (!Array.isArray(e.mem_tombstones)) e.mem_tombstones = [];
    for (const m of e.memories) {
      // Saved by a build before provenance and reuse consent (P1, P2, H1): whether the author ever
      // agreed to reuse cannot be known, so the copy is held off the screens until the operator
      // re-imports it from a current TimeTinker archive (which confirms it) or removes it.
      if (m.source === 'timetinker' && !m.src && !m.legacy) { m.legacy = 'timetinker'; m.hold = true; }
      if (m.source === 'messages' && !m.msg && !m.kept_at && !m.legacy) { m.legacy = 'messages'; m.hold = true; }
    }
  }
  return s;
}

function createService({ store, packs, codes, log = () => {}, now = () => Date.now() }) {
  const pack = (id) => packs.get(id) || null;
  const firstPack = () => packs.values().next().value || null;

  function audit(s, action, exp, detail) {
    // Who did what to which experience. Never message text, names or codes.
    s.audit.push({ at: now(), action, exp: exp || null, detail: detail ? String(detail).slice(0, 80) : '' });
    if (s.audit.length > L.audit) s.audit.splice(0, s.audit.length - L.audit);
  }

  function findExp(s, id) {
    const e = s.experiences.find((x) => x.id === M.cleanId(id, 'Experience'));
    if (!e) throw M.notFound('Experience');
    return e;
  }

  /* ---------------------------------------------------------------- experiences */

  function newExperience(p, b, tzDefault) {
    const e = {
      id: crypto.randomUUID(),
      pack: p.id,
      name: M.cleanText(b.name || `${p.edition || p.name}`, L.name, 'name'),
      enabled: true,
      created_at: now(), updated_at: now(),
      household: M.optText(b.household, L.household, 'household or event name'),
      theme: p.default_theme,
      quality: 'auto',
      reduced_motion: false,
      timezone: tzDefault || M.defaultTimezone(),
      base_url: '',
      target: p.target.at,
      target_label: p.target.label,
      hold_hours: p.target.hold_hours,
      timeline: p.timeline.map((x) => ({ ...x, sections: x.sections ? x.sections.slice() : undefined, disabled: false })),
      default_scene: p.default_scene,
      sections: ['clock', 'countdown', 'messages', 'photos', 'greeting', 'qr'],
      greeting: '',
      personalization: { enabled: false, names: [] },
      dinner: { meal: 'Christmas dinner', at: '12-25T17:00', state: 'auto', poll: false, votes: {} },
      morning: {
        duration_s: p.morning.duration_seconds, title: p.morning.title, checklist: p.morning.checklist.slice(),
        humor_enabled: true, humor: p.morning.humor.slice(), greeting: p.morning.greeting, subgreeting: p.morning.subgreeting, replay_at: null,
      },
      northpole: { norad_embed: false, departure: p.northpole.departure, arrival: p.northpole.arrival, region: p.northpole.region, details: '', greeting: '' },
      guests: { enabled: false, messages: true, attribution: true, notice: '', retention_days: 30 },
      override: null,
      demo: { state: 'stopped', started_at: null, position_ms: 0, speed: 1 },
      demo_data: false,
      codes: { display: 1, join: 1 },
      memories: [], mem_imports: [], mem_tombstones: [],
      ...A.emptyActivities(),
    };
    applyExperience(e, b, p, { creating: true });
    A.seedPolls(e, p);
    try { A.setBingoPhrases(e, null, p); } catch { /* a pack with too few phrases: bingo stays off */ }
    return e;
  }

  /* Every editable field of an experience, validated. Unknown keys are ignored. */
  function applyExperience(e, b, p, { creating = false } = {}) {
    if (b.name !== undefined && !creating) e.name = M.cleanText(b.name, L.name, 'name');
    if (b.household !== undefined && !creating) e.household = M.optText(b.household, L.household, 'household or event name');
    if (b.enabled !== undefined) e.enabled = M.cleanBool(b.enabled, 'enabled');
    if (b.theme !== undefined) {
      if (!p.themes.some((t) => t.id === b.theme)) throw M.bad('choose one of the pack\'s themes');
      e.theme = b.theme;
    }
    if (b.quality !== undefined) e.quality = M.cleanEnum(b.quality, M.QUALITY, 'visual quality');
    if (b.reduced_motion !== undefined) e.reduced_motion = M.cleanBool(b.reduced_motion, 'reduced motion');
    if (b.timezone !== undefined) e.timezone = M.cleanTimezone(b.timezone);
    if (b.base_url !== undefined) e.base_url = M.cleanBaseUrl(b.base_url);
    if (b.target !== undefined) e.target = M.cleanMoment(b.target, 'countdown target');
    if (b.target_label !== undefined) e.target_label = M.cleanText(b.target_label, 40, 'countdown label');
    if (b.default_scene !== undefined) e.default_scene = M.cleanEnum(b.default_scene, M.SCENES, 'default scene');
    if (b.greeting !== undefined) e.greeting = M.optText(b.greeting, L.greeting, 'greeting');
    if (b.sections !== undefined) {
      if (!Array.isArray(b.sections)) throw M.bad('sections must be a list');
      e.sections = [...new Set(b.sections.map((x) => M.cleanEnum(x, M.SECTIONS, 'section')))].slice(0, 6);
    }
    if (b.timeline !== undefined) e.timeline = cleanTimeline(b.timeline);
    if (b.mantel !== undefined) {
      const m = b.mantel;
      if (!m || typeof m !== 'object' || Array.isArray(m)) throw M.bad('Invalid mantel settings');
      e.mantel = {
        count: m.count == null || m.count === '' ? null : M.cleanInt(m.count, 0, 16, 'stocking count'),
        stitch: M.cleanEnum(m.stitch, ['auto', 'name', 'initial', 'blank'], 'embroidery'),
        intensity: M.cleanInt(m.intensity, 1, 3, 'fire intensity'),
        caption: M.cleanBool(m.caption, 'show greeting'),
      };
    }
    if (b.personalization !== undefined) {
      const x = b.personalization || {};
      e.personalization = {
        enabled: x.enabled === undefined ? e.personalization.enabled : M.cleanBool(x.enabled, 'personal greetings'),
        names: x.names === undefined ? e.personalization.names : M.cleanNameList(x.names, L.firstNames, L.nickname, 'first names or nicknames'),
      };
    }
    if (b.dinner !== undefined) {
      const x = b.dinner || {};
      if (x.meal !== undefined) e.dinner.meal = M.cleanText(x.meal, L.meal, 'meal name');
      if (x.at !== undefined) e.dinner.at = M.cleanMoment(x.at, 'meal time');
      if (x.poll !== undefined) e.dinner.poll = M.cleanBool(x.poll, 'meal poll');
    }
    if (b.morning !== undefined) {
      const x = b.morning || {};
      const m = e.morning;
      if (x.duration_s !== undefined) m.duration_s = M.cleanInt(x.duration_s, 20, 300, 'animation length (seconds)');
      if (x.title !== undefined) m.title = M.cleanText(x.title, 60, 'title');
      if (x.checklist !== undefined) m.checklist = M.cleanNameList(x.checklist, L.checklist, 80, 'checklist');
      if (x.humor !== undefined) m.humor = M.cleanNameList(x.humor, L.humor, 100, 'funny messages');
      if (x.humor_enabled !== undefined) m.humor_enabled = M.cleanBool(x.humor_enabled, 'funny messages');
      if (x.greeting !== undefined) m.greeting = M.cleanText(x.greeting, 60, 'greeting');
      if (x.subgreeting !== undefined) m.subgreeting = M.optText(x.subgreeting, L.greeting, 'second line');
    }
    if (b.northpole !== undefined) {
      const x = b.northpole || {};
      const n = e.northpole;
      if (x.norad_embed !== undefined) n.norad_embed = M.cleanBool(x.norad_embed, 'NORAD tracker');
      if (x.departure !== undefined) n.departure = M.cleanMoment(x.departure, 'departure');
      if (x.arrival !== undefined) n.arrival = M.cleanMoment(x.arrival, 'arrival');
      if (x.region !== undefined) n.region = M.cleanText(x.region, L.region, 'general area');
      if (x.details !== undefined) n.details = M.optText(x.details, 120, 'delivery details');
      if (x.greeting !== undefined) n.greeting = M.optText(x.greeting, L.greeting, 'greeting');
    }
    if (b.guests !== undefined) {
      const x = b.guests || {};
      const g = e.guests;
      if (x.enabled !== undefined) g.enabled = M.cleanBool(x.enabled, 'guest participation');
      if (x.messages !== undefined) g.messages = M.cleanBool(x.messages, 'guest messages');
      if (x.attribution !== undefined) g.attribution = M.cleanBool(x.attribution, 'show nicknames');
      if (x.notice !== undefined) g.notice = M.optText(x.notice, 400, 'participation notice');
      if (x.retention_days !== undefined) g.retention_days = M.cleanInt(x.retention_days, 1, 400, 'keep guest messages for (days)');
    }
    e.updated_at = now();
  }

  function cleanTimeline(list) {
    if (!Array.isArray(list)) throw M.bad('the schedule must be a list');
    if (list.length > L.timeline) throw M.bad(`at most ${L.timeline} schedule entries`);
    return list.map((x, i) => {
      const b = x || {};
      const from = M.cleanMoment(b.from, `entry ${i + 1} start`);
      const to = M.cleanMoment(b.to, `entry ${i + 1} end`);
      if (from === to) throw M.bad(`entry ${i + 1} starts and ends at the same moment`);
      const seg = {
        id: typeof b.id === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(b.id) ? b.id : `s${i + 1}-${crypto.randomBytes(2).toString('hex')}`,
        label: M.optText(b.label, 120, `entry ${i + 1} label`),
        from, to,
        scene: M.cleanEnum(b.scene, M.SCENES, `entry ${i + 1} scene`),
        disabled: b.disabled === undefined ? false : M.cleanBool(b.disabled, `entry ${i + 1} disabled`),
      };
      if (b.theme) seg.theme = M.cleanShortId(b.theme, `entry ${i + 1} theme`);
      if (b.sections !== undefined && b.sections !== null) {
        if (!Array.isArray(b.sections)) throw M.bad(`entry ${i + 1} sections must be a list`);
        seg.sections = [...new Set(b.sections.map((s) => M.cleanEnum(s, M.SECTIONS, 'section')))].slice(0, 6);
      }
      return seg;
    });
  }

  function createExperience(ws, b) {
    const p = pack(b.pack || 'christmas') || firstPack();
    if (!p) throw new M.HttpError(503, 'No experience pack is installed');
    return store.mutate(ws, (s) => {
      if (s.experiences.length >= L.experiences) throw M.bad(`at most ${L.experiences} experiences`);
      const e = newExperience(p, b, b.timezone ? M.cleanTimezone(b.timezone) : null);
      s.experiences.push(e);
      store.indexSet(e.id, ws);
      audit(s, 'experience.create', e.id);
      return e.id;
    });
  }

  /* The first-run wizard: settings and one experience, in one step. */
  function setup(ws, b) {
    const id = createExperience(ws, {
      pack: b.pack || 'christmas', name: b.name, household: b.household, timezone: b.timezone, theme: b.theme,
      target: b.target, guests: b.guests ? { enabled: b.guests === true } : undefined, base_url: b.base_url,
    });
    store.mutate(ws, (s) => { s.settings.setup_done = true; });
    return id;
  }

  function updateExperience(ws, id, b) {
    store.mutate(ws, (s) => {
      const e = findExp(s, id);
      applyExperience(e, b, pack(e.pack) || firstPack());
      audit(s, 'experience.update', e.id);
    });
  }

  function duplicateExperience(ws, id) {
    return store.mutate(ws, (s) => {
      if (s.experiences.length >= L.experiences) throw M.bad(`at most ${L.experiences} experiences`);
      const src = findExp(s, id);
      const copy = structuredClone(src);
      copy.id = crypto.randomUUID();
      copy.name = `${src.name} (copy)`.slice(0, L.name);
      copy.created_at = now(); copy.updated_at = now();
      copy.codes = { display: 1, join: 1 };
      copy.override = null;
      copy.demo = { state: 'stopped', started_at: null, position_ms: 0, speed: 1 };
      // Games start fresh and nobody's answers, votes, cards or Secret Santa draw come along.
      Object.assign(copy, A.emptyActivities(), { polls: src.polls.map((p) => ({ ...p, id: crypto.randomUUID(), counts: p.options.map(() => 0), voters: {}, open: false })) });
      copy.trivia.custom = src.trivia.custom.slice();
      copy.bingo.phrases = src.bingo.phrases.slice();
      copy.roulette.names = src.roulette.names.slice();
      copy.roulette.remaining = src.roulette.names.slice();
      copy.dinner = { ...src.dinner, votes: {}, state: 'auto' };
      copy.memories = []; copy.mem_imports = []; copy.mem_tombstones = [];
      s.experiences.push(copy);
      store.indexSet(copy.id, ws);
      audit(s, 'experience.duplicate', copy.id);
      return copy.id;
    });
  }

  async function deleteExperience(ws, id) {
    const photoIds = store.mutate(ws, (s) => {
      const e = findExp(s, id);
      s.experiences = s.experiences.filter((x) => x.id !== e.id);
      s.messages = s.messages.filter((m) => m.exp !== e.id);
      const gone = s.photos.filter((p) => p.exp === e.id).map((p) => p.id);
      s.photos = s.photos.filter((p) => p.exp !== e.id);
      store.indexSet(e.id, null);
      audit(s, 'experience.delete', e.id);
      return gone;
    });
    for (const p of photoIds) await store.removePhotoFiles(ws, p);
  }

  function rotateCodes(ws, id, which) {
    store.mutate(ws, (s) => {
      const e = findExp(s, id);
      const w = M.cleanEnum(which, ['display', 'join', 'both'], 'which codes');
      if (w === 'display' || w === 'both') e.codes.display += 1;
      if (w === 'join' || w === 'both') e.codes.join += 1;
      audit(s, 'codes.rotate', e.id, w);
    });
  }

  function codesFor(e) {
    const join = codes.make('join', e.id, e.codes.join);
    return {
      display_code: codes.make('display', e.id, e.codes.display),
      join_code: join,
      join_url: e.base_url ? `${e.base_url}/plugins/holidaytinker/join.html#${join}` : '',
    };
  }

  /* ---------------------------------------------------------------- overrides, morning, dinner, demo */

  function setOverride(ws, id, b) {
    store.mutate(ws, (s) => {
      const e = findExp(s, id);
      if (b === null || b.clear) { e.override = null; audit(s, 'override.clear', e.id); return; }
      const scene = M.cleanEnum(b.scene, M.SCENES, 'scene');
      const p = pack(e.pack) || firstPack();
      const theme = b.theme ? M.cleanShortId(b.theme, 'theme') : null;
      if (theme && !p.themes.some((t) => t.id === theme)) throw M.bad('choose one of the pack\'s themes');
      const minutes = b.minutes === null || b.minutes === undefined ? null : M.cleanInt(b.minutes, 1, 7 * 24 * 60, 'minutes');
      e.override = { scene, theme, set_at: now(), until: minutes === null ? null : now() + minutes * 60000 };
      if (scene === 'morning') e.morning.replay_at = now();
      audit(s, 'override.set', e.id, scene);
    });
  }

  function replayMorning(ws, id) {
    store.mutate(ws, (s) => { const e = findExp(s, id); e.morning.replay_at = now(); audit(s, 'morning.replay', e.id); });
  }

  function setDinner(ws, id, state) {
    store.mutate(ws, (s) => {
      const e = findExp(s, id);
      e.dinner.state = M.cleanEnum(state, ['auto', 'ready', 'later'], 'dinner state');
      if (e.dinner.state === 'auto') e.dinner.votes = {};
      audit(s, 'dinner.state', e.id, e.dinner.state);
    });
  }

  /*
   * The demo clock. Accelerated time lives ONLY here: a screen in the demo scene positions itself
   * from (server now - started_at) or the stored pause position. Nothing else reads these values,
   * and the real clock is never touched.
   */
  function demoControl(ws, id, action) {
    store.mutate(ws, (s) => {
      const e = findExp(s, id);
      const p = pack(e.pack) || firstPack();
      const seq = p.demo.sequence;
      const d = e.demo;
      const t = now();
      const pos = T.demoPosition(d, t);
      const step = T.demoStep(seq, pos);
      const act = M.cleanEnum(action, ['start', 'pause', 'resume', 'restart', 'next', 'prev', 'exit'], 'demo action');
      const seek = (ms) => { if (d.state === 'paused') d.position_ms = ms; else { d.state = 'running'; d.started_at = t - ms; } };
      if (act === 'start' || act === 'restart') { d.state = 'running'; d.started_at = t; d.position_ms = 0; }
      else if (act === 'pause') { if (d.state === 'running') { d.state = 'paused'; d.position_ms = pos; } }
      else if (act === 'resume') { if (d.state === 'paused') { d.state = 'running'; d.started_at = t - d.position_ms; } }
      else if (act === 'exit') { d.state = 'stopped'; d.started_at = null; d.position_ms = 0; }
      else if (act === 'next' || act === 'prev') {
        if (d.state === 'stopped') { d.state = 'running'; d.started_at = t; d.position_ms = 0; }
        const i = step ? step.index : 0;
        const n = seq.length;
        const j = act === 'next' ? (i + 1) % n : (step && step.t > 3000 ? i : (i - 1 + n) % n);
        seek(T.demoStepStart(seq, j));
      }
      audit(s, 'demo.' + act, e.id);
    });
  }

  /* ---------------------------------------------------------------- messages and moderation */

  function pruneGuests(s, t = now()) {
    // Guest contributions older than their experience's retention period go, in every state.
    const keep = new Map(s.experiences.map((e) => [e.id, (e.guests.retention_days || 30) * DAY]));
    const before = s.messages.length;
    s.messages = s.messages.filter((m) => m.source !== 'guest' || !keep.has(m.exp) || t - m.created_at < keep.get(m.exp));
    // Guest sessions (a nickname and when the phone was last seen) follow the same period.
    for (const e of s.experiences) {
      const limit = keep.get(e.id);
      for (const [k, v] of Object.entries(e.sessions || {})) if (!v || !Number.isFinite(v.seen) || t - v.seen >= limit) delete e.sessions[k];
    }
    return before - s.messages.length;
  }

  function addAdminMessage(ws, id, b) {
    store.mutate(ws, (s) => {
      const e = findExp(s, id);
      if (s.messages.filter((m) => m.exp === e.id).length >= L.messages) throw M.bad(`at most ${L.messages} messages`);
      s.messages.push({
        id: crypto.randomUUID(), exp: e.id, text: M.cleanText(b.text, L.message, 'message', { multiline: true }),
        nick: M.optText(b.nick, L.nickname, 'from'), attributed: true, status: 'approved', source: 'admin',
        created_at: now(), decided_at: now(),
      });
      audit(s, 'message.add', e.id);
    });
  }

  /* A guest's message: always waits for a moderator. Consent is required and recorded. */
  function guestMessage(ws, expId, sid, b) {
    return store.mutate(ws, (s) => {
      pruneGuests(s);
      const e = findExp(s, expId);
      if (!e.enabled || !e.guests.enabled || !e.guests.messages) throw new M.HttpError(403, 'Messages are not being collected right now');
      if (b.consent !== true) throw M.bad('please confirm you are happy for this to be shown');
      const sk = sessionKey(e.id, sid);
      const mine = s.messages.filter((m) => m.exp === e.id && m.session === sk && m.status === 'pending').length;
      if (mine >= 5) throw M.conflict('you have 5 messages waiting for approval already');
      if (s.messages.filter((m) => m.exp === e.id && m.status === 'pending').length >= L.messagesPending) throw M.conflict('too many messages are waiting; try again later');
      if (s.messages.filter((m) => m.exp === e.id).length >= L.messages) throw M.conflict('the message wall is full');
      const msg = {
        id: crypto.randomUUID(), exp: e.id, text: M.cleanText(b.text, L.message, 'message', { multiline: true }),
        // Named only when the guest saw and ticked "show my nickname" (the box exists only when the
        // experience shows nicknames). Kept as a memory only with its own, separate consent.
        nick: M.optText(b.nick, L.nickname, 'nickname'), attributed: !!(e.guests.attribution && b.show_name === true), status: 'pending', source: 'guest',
        consent: true, keep: b.keep_memory === true, session: sk, created_at: now(), decided_at: null,
      };
      s.messages.push(msg);
      A.touchSession(e, sk, b.nick);
      audit(s, 'message.submit', e.id);
      return { id: msg.id, status: msg.status };
    });
  }

  function moderate(ws, b) {
    const action = M.cleanEnum(b.action, ['approve', 'reject', 'hide', 'remove'], 'action');
    const kind = M.cleanEnum(b.kind || 'message', ['message', 'photo'], 'kind');
    if (!Array.isArray(b.ids) || !b.ids.length || b.ids.length > 200) throw M.bad('choose 1 to 200 items');
    const ids = b.ids.map((x) => M.cleanId(x, 'Item'));
    const removedPhotos = store.mutate(ws, (s) => {
      const list = kind === 'message' ? s.messages : s.photos;
      const items = ids.map((id) => list.find((x) => x.id === id)).filter(Boolean);
      if (!items.length) throw M.notFound('Item');
      const state = { approve: 'approved', reject: 'rejected', hide: 'hidden' }[action];
      for (const it of items) { if (state) { it.status = state; it.decided_at = now(); } }
      const gone = [];
      if (kind === 'message' && action !== 'approve') {
        // A memory saved from a message goes when the message is hidden, rejected or removed.
        const ids2 = new Set(items.map((x) => x.id));
        for (const ex of s.experiences) ex.memories = ex.memories.filter((m) => !(m.msg && ids2.has(m.msg)));
      }
      if (action === 'remove') {
        const set = new Set(items.map((x) => x.id));
        if (kind === 'message') s.messages = s.messages.filter((m) => !set.has(m.id));
        else { s.photos = s.photos.filter((p) => !set.has(p.id)); gone.push(...set); }
      }
      audit(s, `${kind}.${action}`, null, String(items.length));
      return gone;
    });
    return Promise.all(removedPhotos.map((id) => store.removePhotoFiles(ws, id)));
  }

  /* ---------------------------------------------------------------- photos (metadata) */

  function photoBudget(s) { return s.photos.reduce((a, p) => a + (p.bytes || 0), 0); }

  function addPhotoRecord(ws, expId, rec, b) {
    return store.mutate(ws, (s) => {
      const e = findExp(s, expId);
      if (s.photos.filter((p) => p.exp === e.id).length >= L.photos) throw M.bad(`at most ${L.photos} photos per experience`);
      if (photoBudget(s) + rec.bytes > L.photoStoreBytes) throw M.bad('photo storage for this workspace is full; remove some photos first');
      s.photos.push({
        id: rec.id, exp: e.id, caption: M.optText(b.caption, L.caption, 'caption'), nick: M.optText(b.nick, L.nickname, 'from'),
        year: b.year === undefined || b.year === null || b.year === '' ? null : M.cleanInt(b.year, 1900, 2200, 'year'),
        memory: b.memory === true, width: rec.width, height: rec.height, bytes: rec.bytes,
        status: 'approved', source: 'admin', created_at: now(), decided_at: now(),
      });
      audit(s, 'photo.add', e.id);
      return rec.id;
    });
  }

  function updatePhoto(ws, photoId, b) {
    store.mutate(ws, (s) => {
      const p = s.photos.find((x) => x.id === M.cleanId(photoId, 'Photo'));
      if (!p) throw M.notFound('Photo');
      if (b.caption !== undefined) p.caption = M.optText(b.caption, L.caption, 'caption');
      if (b.status !== undefined) { p.status = M.cleanEnum(b.status, M.MOD_STATES, 'status'); p.decided_at = now(); }
      if (b.year !== undefined) p.year = b.year === null || b.year === '' ? null : M.cleanInt(b.year, 1900, 2200, 'year');
      if (b.memory !== undefined) p.memory = M.cleanBool(b.memory, 'memory');
    });
  }

  function photoUsage(s) { return { bytes: photoBudget(s), limit: L.photoStoreBytes }; }

  /* ---------------------------------------------------------------- memories */

  /*
   * Memories are approved, consented text from past years, added three ways: typed by an editor,
   * kept from this year's approved messages ("Save to memories"), or imported from a TimeTinker
   * PUBLIC archive (lib/integrations.js), which is re-filtered here.
   */
  function addMemory(s, e, m) {
    if (e.memories.length >= L.memories) throw M.bad(`at most ${L.memories} memories`);
    const rec = {
      id: crypto.randomUUID(), year: m.year, q: M.optText(m.q, 160, 'question'), text: M.cleanText(m.text, L.message, 'memory', { multiline: true }),
      nick: M.optText(m.nick, L.nickname, 'name'), source: m.source || 'admin', created_at: Number.isFinite(m.created_at) ? m.created_at : now(),
    };
    if (m.src) rec.src = m.src;          // where an imported memory came from (lib/integrations.js)
    if (m.msg) rec.msg = m.msg;          // the message it was saved from
    if (m.kept_at) rec.kept_at = m.kept_at;   // when it was saved with consent (survives the message's own retention)
    if (m.legacy) { rec.legacy = m.legacy; rec.hold = true; }
    e.memories.push(rec);
    return rec;
  }

  function memoryAdd(ws, id, b) {
    store.mutate(ws, (s) => {
      const e = findExp(s, id);
      addMemory(s, e, { year: M.cleanInt(b.year, 1900, 2200, 'year'), q: b.q, text: b.text, nick: b.nick, source: 'admin' });
      audit(s, 'memory.add', e.id);
    });
  }

  function memoryFromMessages(ws, id, year) {
    return store.mutate(ws, (s) => {
      const e = findExp(s, id);
      const y = M.cleanInt(year, 1900, 2200, 'year');
      const have = new Set(e.memories.map((m) => m.text));
      const saved = new Set(e.memories.filter((m) => m.msg).map((m) => m.msg));
      let n = 0;
      for (const msg of s.messages) {
        if (msg.exp !== e.id || msg.status !== 'approved' || have.has(msg.text) || saved.has(msg.id)) continue;
        // A guest's message becomes a memory only if the guest ticked "keep it as a memory"; the
        // demo's fictional messages never do. Hosts' own messages may.
        if (msg.source === 'demo' || (msg.source === 'guest' && msg.keep !== true)) continue;
        if (e.memories.length >= L.memories) break;
        const nick = msg.source === 'guest' ? (e.guests.attribution && msg.attributed ? msg.nick : '') : msg.nick;
        addMemory(s, e, { year: y, q: '', text: msg.text, nick, source: 'messages', msg: msg.id, kept_at: now() });
        n++;
      }
      audit(s, 'memory.from_messages', e.id, String(n));
      return n;
    });
  }

  function memoryDelete(ws, id, memId) {
    store.mutate(ws, (s) => {
      const e = findExp(s, id);
      const m = e.memories.find((x) => x.id === memId);
      if (!m) throw M.notFound('Memory');
      e.memories = e.memories.filter((x) => x.id !== memId);
      // An imported memory removed by hand stays removed: no file can bring it back silently.
      if (m.src && m.src.key) integrations.tombstone(e, m.src.key, 'removed', null, now());
      audit(s, 'memory.delete', e.id);
    });
  }

  /* ---------------------------------------------------------------- demo data */

  /*
   * "Reset demonstration data": fills one experience with the pack's fictional family (no real
   * people, no photographs; the demo photo wall draws its own illustrations), marks it as demo,
   * and can be cleared again in one click.
   */
  function loadDemo(ws, id) {
    store.mutate(ws, (s) => {
      const e = findExp(s, id);
      const p = pack(e.pack) || firstPack();
      s.messages = s.messages.filter((m) => !(m.exp === e.id && m.source === 'demo'));
      for (const m of p.demo.messages) {
        s.messages.push({ id: crypto.randomUUID(), exp: e.id, text: m.text, nick: m.nick, attributed: true, status: 'approved', source: 'demo', created_at: now(), decided_at: now() });
      }
      e.memories = e.memories.filter((m) => m.source !== 'demo');
      for (const m of p.demo.memories) addMemory(s, e, { ...m, source: 'demo' });
      if (!e.household) e.household = p.demo.household;
      e.roulette.names = ['Holly', 'Pip', 'Aunt Juniper', 'Cousin Bram', 'Grandpa Alder'];
      e.roulette.remaining = e.roulette.names.slice();
      e.roulette.history = []; e.roulette.current = null;
      e.demo_data = true;
      audit(s, 'demo.load', e.id);
    });
  }

  function clearDemo(ws, id) {
    store.mutate(ws, (s) => {
      const e = findExp(s, id);
      s.messages = s.messages.filter((m) => !(m.exp === e.id && m.source === 'demo'));
      e.memories = e.memories.filter((m) => m.source !== 'demo');
      e.demo_data = false;
      e.demo = { state: 'stopped', started_at: null, position_ms: 0, speed: 1 };
      audit(s, 'demo.clear', e.id);
    });
  }

  /* ---------------------------------------------------------------- backup */

  /*
   * A workspace backup: settings, experiences, messages and photo records. Not in it: the plugin
   * secret, guest session keys and individual votes (counts only), Secret Santa claim hashes and
   * the draw, and photo files (download those from the Photo wall; the backup lists them).
   */
  function exportWorkspace(ws) {
    const s = store.load(ws);
    const strip = (e) => {
      const x = structuredClone(e);
      delete x.sessions;
      x.polls = x.polls.map((p) => ({ ...p, voters: {} }));
      x.trivia.session = null;
      x.bingo.cards = {};
      x.guesswho.guesses = {};
      x.dinner.votes = {};
      x.santa = { participants: x.santa.participants.map((p) => ({ name: p.name })), exclusions: x.santa.exclusions };
      return x;
    };
    return {
      format: 'holidaytinker-backup', version: 1, exported_at: new Date(now()).toISOString(),
      settings: s.settings,
      experiences: s.experiences.map(strip),
      messages: s.messages.map((m) => { const x = { ...m }; delete x.session; return x; }),
      photos: s.photos.map((p) => ({ ...p, file_included: false })),
    };
  }

  function importWorkspace(ws, doc, { replace = false, onRemovedPhotos = () => {} } = {}) {
    if (!doc || doc.format !== 'holidaytinker-backup' || doc.version !== 1) throw M.bad('not a HolidayTinker backup file');
    if (!Array.isArray(doc.experiences) || doc.experiences.length > L.experiences) throw M.bad('the backup has too many experiences');
    return store.mutate(ws, (s) => {
      let removedPhotos = [];
      if (replace) {
        // Replace means replace: the photos of the experiences being replaced go too, records and
        // files (a backup has photo records only, never files).
        for (const e of s.experiences) store.indexSet(e.id, null);
        removedPhotos = s.photos.map((p) => p.id);
        s.experiences = []; s.messages = []; s.photos = [];
      }
      const idMap = new Map();
      let added = 0;
      for (const raw of doc.experiences) {
        if (s.experiences.length >= L.experiences) break;
        const p = pack(raw && raw.pack) || firstPack();
        if (!p) break;
        // Rebuild through the same validation as the dashboard: an edited backup cannot store a bad value.
        const e = newExperience(p, { name: raw.name || p.name, household: raw.household || '' }, raw.timezone ? M.cleanTimezone(raw.timezone) : null);
        const fields = ['enabled', 'theme', 'quality', 'reduced_motion', 'base_url', 'target', 'target_label', 'default_scene', 'greeting', 'sections',
          'timeline', 'personalization', 'mantel', 'dinner', 'morning', 'northpole', 'guests'];
        const b = {};
        for (const f of fields) if (raw[f] !== undefined) b[f] = raw[f];
        if (b.dinner) b.dinner = { meal: b.dinner.meal, at: b.dinner.at, poll: b.dinner.poll };
        if (b.morning) { b.morning = { ...b.morning }; delete b.morning.replay_at; }
        applyExperience(e, b, p);
        if (raw.trivia && Array.isArray(raw.trivia.custom)) A.setCustomTrivia(e, raw.trivia.custom.slice(0, L.triviaCustom), raw.trivia.use_builtin);
        if (raw.roulette && Array.isArray(raw.roulette.names)) A.setRouletteNames(e, raw.roulette.names);
        if (raw.bingo && Array.isArray(raw.bingo.phrases) && raw.bingo.phrases.length >= 24) A.setBingoPhrases(e, raw.bingo.phrases, p);
        if (Array.isArray(raw.polls)) { e.polls = []; for (const pl of raw.polls.slice(0, L.polls)) A.addPoll(e, pl); }
        if (raw.santa && Array.isArray(raw.santa.participants)) A.setSanta(e, { names: raw.santa.participants.map((x) => x && x.name), exclusions: raw.santa.exclusions || [] });
        if (Array.isArray(raw.memories)) {
          for (const m of raw.memories.slice(0, L.memories)) {
            try { addMemory(s, e, restoredMemory(m)); } catch { /* a memory that does not validate is skipped */ }
          }
        }
        e.mem_imports = cleanImports(raw.mem_imports);
        e.mem_tombstones = cleanTombstones(raw.mem_tombstones);
        s.experiences.push(e);
        store.indexSet(e.id, ws);
        if (raw.id) idMap.set(raw.id, e.id);
        added++;
      }
      const msgMap = new Map();
      for (const m of Array.isArray(doc.messages) ? doc.messages.slice(0, L.messages * L.experiences) : []) {
        const exp = idMap.get(m && m.exp);
        if (!exp) continue;
        try {
          const nid = crypto.randomUUID();
          if (typeof m.id === 'string') msgMap.set(m.id, nid);
          s.messages.push({
            id: nid, exp, keep: m.keep === true, text: M.cleanText(m.text, L.message, 'message', { multiline: true }), nick: M.optText(m.nick, L.nickname, 'nickname'),
            attributed: m.attributed !== false, status: M.MOD_STATES.includes(m.status) ? m.status : 'pending',
            source: ['admin', 'guest', 'demo'].includes(m.source) ? m.source : 'admin', consent: m.source === 'guest' ? m.consent === true : undefined,
            created_at: Number.isFinite(m.created_at) ? m.created_at : now(), decided_at: Number.isFinite(m.decided_at) ? m.decided_at : null,
          });
        } catch { /* a message that does not validate is skipped */ }
      }
      // Memories saved from messages follow their message's new id (or keep only their consent time).
      for (const ex of s.experiences) for (const m of ex.memories) if (m.msg) { const nid = msgMap.get(m.msg); if (nid) m.msg = nid; else delete m.msg; }
      audit(s, 'backup.import', null, String(added));
      onRemovedPhotos(removedPhotos);
      return added;
    });
  }

  /* A memory from a backup file, re-validated; provenance kept only when it is well formed. */
  const KEY_RE = /^tt:[A-Za-z0-9_-]{8,64}:[A-Za-z0-9_-]{8,64}$/;
  const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
  function restoredMemory(m) {
    const src = m.src && typeof m.src === 'object' && KEY_RE.test(String(m.src.key)) && ID_RE.test(String(m.src.campaign)) && ID_RE.test(String(m.src.entry))
      && m.src.key === `tt:${m.src.campaign}:${m.src.entry}` && ['public_anonymous', 'public_attributed'].includes(m.src.visibility)
      ? { key: m.src.key, campaign: m.src.campaign, entry: m.src.entry, export_id: String(m.src.export_id || '').slice(0, 64),
        exported_at: Number(m.src.exported_at) || 0, imported_at: Number(m.src.imported_at) || 0, batch: String(m.src.batch || '').slice(0, 64), visibility: m.src.visibility }
      : null;
    const source = ['admin', 'messages', 'timetinker', 'import', 'demo'].includes(m.source) ? m.source : 'import';
    const out = { year: Number.isInteger(m.year) ? m.year : null, q: m.q, text: m.text, nick: m.nick, source, created_at: m.created_at };
    if (src) out.src = src;
    if (typeof m.msg === 'string') out.msg = m.msg;
    if (Number.isFinite(m.kept_at)) out.kept_at = m.kept_at;
    if (m.legacy || (source === 'timetinker' && !src) || (source === 'messages' && !out.msg && !out.kept_at)) out.legacy = m.legacy === 'messages' || source === 'messages' ? 'messages' : 'timetinker';
    return out;
  }
  function cleanTombstones(v) {
    return (Array.isArray(v) ? v : []).filter((x) => x && KEY_RE.test(String(x.key)) && ['removed', 'withdrawn'].includes(x.kind)).slice(-L.memTombstones)
      .map((x) => ({ key: x.key, kind: x.kind, at: Number(x.at) || now(), source_exported_at: Number(x.source_exported_at) || null }));
  }
  function cleanImports(v) {
    return (Array.isArray(v) ? v : []).filter((x) => x && ID_RE.test(String(x.id))).slice(-100)
      .map((x) => ({ id: x.id, at: Number(x.at) || 0, exported_at: Number(x.exported_at) || 0, export_id: String(x.export_id || '').slice(0, 64), generator: String(x.generator || '').slice(0, 40), added: Number(x.added) || 0 }));
  }

  /* "Delete all HolidayTinker data" for this workspace: everything goes, the workspace can start over. */
  async function deleteAllData(ws) {
    const photoIds = store.mutate(ws, (s) => {
      for (const e of s.experiences) store.indexSet(e.id, null);
      const ids = s.photos.map((p) => p.id);
      Object.assign(s, emptyState(ws));
      return ids;
    });
    for (const id of photoIds) await store.removePhotoFiles(ws, id);
    await store.flush();
  }

  return {
    pack, firstPack, findExp, audit, codesFor,
    createExperience, setup, updateExperience, duplicateExperience, deleteExperience, rotateCodes,
    setOverride, replayMorning, setDinner, demoControl,
    pruneGuests, addAdminMessage, guestMessage, moderate,
    addPhotoRecord, updatePhoto, photoUsage,
    memoryAdd, memoryFromMessages, memoryDelete, addMemory,
    loadDemo, clearDemo, exportWorkspace, importWorkspace, deleteAllData,
    store, now,
  };
}

module.exports = { createService, emptyState, normalise };
