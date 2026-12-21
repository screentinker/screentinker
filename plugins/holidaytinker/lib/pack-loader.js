'use strict';

/*
 * Experience packs: DECLARATIVE ONLY.
 *
 * A pack is a folder of JSON files under packs/<id>/ (manifest.json plus the files it names). It
 * says what a holiday looks like (themes, colors, dates, a default timeline, strings, games
 * content) and chooses among the renderers HolidayTinker already has. It can never carry code:
 * only .json is read, every value is validated and copied into a fresh object of known shape, and
 * anything unknown is dropped. A renderer a pack names that does not exist falls back to the
 * pack's first theme's renderer, then 'classic', with a log line.
 *
 * Packs load once at activation, synchronously (activate() must not wait), and are frozen.
 */

const fs = require('fs');
const path = require('path');
const T = require('./timeline');
const M = require('./model');

const RENDERERS = Object.freeze(['classic', 'winter', 'northpole', 'cozy']);
const FONTS = Object.freeze(['serif', 'sans', 'mono']);
const PALETTE_KEYS = Object.freeze(['bg', 'bg2', 'accent', 'accent2', 'text', 'muted', 'light']);
const MAX_FILE_BYTES = 512 * 1024;
const PACK_ID_RE = /^[a-z][a-z0-9-]{1,39}$/;

function readJson(dir, rel) {
  if (typeof rel !== 'string' || !/^[a-z0-9_/-]+\.json$/.test(rel) || rel.includes('..')) {
    throw new Error(`file name not allowed: ${rel}`);
  }
  const file = path.join(dir, rel);
  const real = fs.realpathSync(file);
  const root = fs.realpathSync(dir);
  if (real !== root && !real.startsWith(root + path.sep)) throw new Error(`file outside the pack: ${rel}`);
  const st = fs.statSync(real);
  if (!st.isFile() || st.size > MAX_FILE_BYTES) throw new Error(`file too large or not a file: ${rel}`);
  return JSON.parse(fs.readFileSync(real, 'utf8'));
}

const str = (v, max, d = '') => (typeof v === 'string' ? M.cleanText(v.slice(0, max * 4), max, 'text', { required: false }).slice(0, max) : d);
const color = (v, d) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : d);
const arr = (v) => (Array.isArray(v) ? v : []);

function theme(t, log) {
  const id = typeof t.id === 'string' && PACK_ID_RE.test(t.id) ? t.id : null;
  if (!id) return null;
  let renderer = typeof t.renderer === 'string' ? t.renderer : 'classic';
  if (!RENDERERS.includes(renderer)) { log(`theme ${id}: unknown renderer "${renderer}", using classic`); renderer = 'classic'; }
  const p = t.palette || {};
  const palette = {};
  const defaults = { bg: '#0b2418', bg2: '#14402b', accent: '#e8c46a', accent2: '#8c1c2b', text: '#fbf4e4', muted: '#cdbf9c', light: '#fff6d8' };
  for (const k of PALETTE_KEYS) palette[k] = color(p[k], defaults[k]);
  return {
    id, renderer, palette,
    name: str(t.name, 60, id), description: str(t.description, 200),
    font: FONTS.includes(t.font) ? t.font : 'serif',
  };
}

function segment(s) {
  if (!s || typeof s !== 'object') return null;
  if (!T.parseMD(s.from) || !T.parseMD(s.to) || s.from === s.to) return null;
  if (!M.SCENES.includes(s.scene)) return null;
  const out = { id: typeof s.id === 'string' && PACK_ID_RE.test(s.id) ? s.id : null, label: str(s.label, 120), from: s.from, to: s.to, scene: s.scene };
  if (!out.id) return null;
  if (Array.isArray(s.sections)) out.sections = s.sections.filter((x) => M.SECTIONS.includes(x)).slice(0, 6);
  return out;
}

function trivia(q) {
  if (!q || typeof q !== 'object' || typeof q.q !== 'string') return null;
  const choices = arr(q.choices).filter((c) => typeof c === 'string' && c.trim()).slice(0, M.LIMITS.choices).map((c) => str(c, M.LIMITS.choice));
  const answer = Number.isInteger(q.answer) && q.answer >= 0 && q.answer < choices.length ? q.answer : -1;
  if (choices.length < 2 || answer < 0) return null;
  return { id: typeof q.id === 'string' && PACK_ID_RE.test(q.id) ? q.id : null, q: str(q.q, 200), choices, answer };
}

function loadPack(dir, { log = () => {} } = {}) {
  const m = readJson(dir, 'manifest.json');
  if (m.format !== 'holidaytinker-pack' || m.version !== 1) throw new Error('not a HolidayTinker pack (format/version)');
  if (typeof m.id !== 'string' || !PACK_ID_RE.test(m.id)) throw new Error('pack id must be lowercase letters, digits and dashes');
  const c = m.content || {};
  const opt = (rel, d) => { if (!rel) return d; try { return readJson(dir, rel); } catch (e) { log(`pack ${m.id}: ${rel}: ${e.message}`); return d; } };

  const themes = arr(opt(m.themes, [])).map((t) => theme(t, log)).filter(Boolean).slice(0, 12);
  if (!themes.length) themes.push(theme({ id: 'classic', renderer: 'classic', name: 'Classic' }, log));
  const timeline = arr(m.timeline).map(segment).filter(Boolean).slice(0, M.LIMITS.timeline);
  const targetAt = m.target && T.parseMD(m.target.at) ? m.target.at : '12-25T00:00';

  const strings = {};
  const rawStrings = opt(c.strings, {});
  for (const [k, v] of Object.entries(rawStrings || {})) {
    if (/^[a-z0-9_]{1,40}$/.test(k) && typeof v === 'string') strings[k] = str(v, 200);
  }

  const morning = opt(c.morning, {}) || {};
  const northpole = opt(c.northpole, {}) || {};
  const demo = opt(c.demo, {}) || {};

  const pack = {
    id: m.id,
    name: str(m.name, 60, m.id),
    edition: str(m.edition, 60),
    description: str(m.description, 300),
    season: { from: T.parseMD(m.season && m.season.from) ? m.season.from : null, to: T.parseMD(m.season && m.season.to) ? m.season.to : null },
    target: { label: str(m.target && m.target.label, 40, 'the big day'), at: targetAt, hold_hours: Math.min(72, Math.max(0, Number(m.target && m.target.hold_hours) || 24)) },
    default_theme: themes.some((t) => t.id === m.default_theme) ? m.default_theme : themes[0].id,
    default_scene: M.SCENES.includes(m.default_scene) ? m.default_scene : 'countdown',
    themes,
    timeline,
    scenes: arr(m.scenes).filter((s) => s && M.SCENES.includes(s.id)).map((s) => ({ id: s.id, label: str(s.label, 60, s.id) })),
    activities: arr(m.activities).filter((a) => typeof a === 'string' && PACK_ID_RE.test(a)),
    strings,
    greetings: arr(opt(c.greetings, [])).filter((g) => g && typeof g.text === 'string').slice(0, 40).map((g) => ({ lang: str(g.lang, 30), text: str(g.text, 60) })),
    trivia: arr(opt(c.trivia, [])).map(trivia).filter(Boolean).slice(0, 200),
    polls: arr(opt(c.polls, [])).filter((p) => p && typeof p.q === 'string').slice(0, 40).map((p) => ({
      id: typeof p.id === 'string' && PACK_ID_RE.test(p.id) ? p.id : null, q: str(p.q, 160),
      options: arr(p.options).filter((o) => typeof o === 'string').slice(0, M.LIMITS.pollOptions).map((o) => str(o, M.LIMITS.choice)),
    })).filter((p) => p.id && p.options.length >= 2),
    bingo: arr(opt(c.bingo, [])).filter((b) => typeof b === 'string').slice(0, M.LIMITS.bingoPhrases).map((b) => str(b, 80)),
    morning: {
      duration_seconds: Math.min(300, Math.max(20, Number(morning.duration_seconds) || 75)),
      title: str(morning.title, 60, 'NORTH POLE DELIVERY SYSTEM'),
      checklist: arr(morning.checklist).filter((x) => typeof x === 'string').slice(0, M.LIMITS.checklist).map((x) => str(x, 80)),
      humor: arr(morning.humor).filter((x) => typeof x === 'string').slice(0, M.LIMITS.humor).map((x) => str(x, 100)),
      greeting: str(morning.greeting, 60, 'Merry Christmas!'),
      subgreeting: str(morning.subgreeting, 160),
    },
    northpole: {
      departure: T.parseMD(northpole.departure) ? northpole.departure : '12-24T18:00',
      arrival: T.parseMD(northpole.arrival) ? northpole.arrival : '12-25T00:30',
      region: str(northpole.region, M.LIMITS.region, 'Your neighborhood'),
      presents_total: Math.min(1e10, Math.max(1, Number(northpole.presents_total) || 1e9)),
      route: arr(northpole.route).filter((p) => p && typeof p.name === 'string' && Number.isFinite(p.x) && Number.isFinite(p.y)).slice(0, 20)
        .map((p) => ({ name: str(p.name, 40), x: Math.min(1, Math.max(0, p.x)), y: Math.min(1, Math.max(0, p.y)) })),
      weather: arr(northpole.weather).filter((x) => typeof x === 'string').slice(0, 12).map((x) => str(x, 60)),
      log: arr(northpole.log).filter((x) => typeof x === 'string').slice(0, 20).map((x) => str(x, 80)),
    },
    demo: {
      title: str(demo.title, 60, 'Demo'),
      household: str(demo.household, M.LIMITS.household, 'Our family'),
      sequence: arr(demo.sequence).filter((s) => s && M.DEMO_SCENES.includes(s.scene)).slice(0, 30).map((s) => ({
        id: typeof s.id === 'string' && PACK_ID_RE.test(s.id) ? s.id : s.scene, scene: s.scene,
        seconds: Math.min(120, Math.max(5, Number(s.seconds) || 20)), label: str(s.label, 60, s.scene),
      })),
      messages: arr(demo.messages).filter((x) => x && typeof x.text === 'string').slice(0, 20).map((x) => ({ text: str(x.text, M.LIMITS.message), nick: str(x.nick, M.LIMITS.nickname) })),
      photos: arr(demo.photos).filter((x) => x && typeof x.art === 'string').slice(0, 12).map((x) => ({ art: str(x.art, 20), caption: str(x.caption, M.LIMITS.caption) })),
      memories: arr(demo.memories).filter((x) => x && typeof x.text === 'string').slice(0, 20).map((x) => ({
        year: Number.isInteger(x.year) ? x.year : null, q: str(x.q, 160), text: str(x.text, M.LIMITS.message), nick: str(x.nick, M.LIMITS.nickname),
      })),
      trivia: arr(demo.trivia).filter((x) => typeof x === 'string').slice(0, 10),
    },
  };
  if (pack.northpole.route.length < 2) pack.northpole.route = [{ name: 'North Pole', x: 0.5, y: 0.05 }, { name: pack.northpole.region, x: 0.4, y: 0.5 }];
  return deepFreeze(pack);
}

function deepFreeze(o) {
  if (o && typeof o === 'object') { for (const v of Object.values(o)) deepFreeze(v); Object.freeze(o); }
  return o;
}

/** Every pack folder under root. A broken pack is skipped with a log line (P3). */
function loadPacks(root, { log = () => {} } = {}) {
  const out = new Map();
  let names = [];
  try { names = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return out; }
  for (const n of names.sort()) {
    if (!PACK_ID_RE.test(n)) continue;
    try {
      const p = loadPack(path.join(root, n), { log });
      if (p.id !== n) { log(`pack folder ${n} declares id ${p.id}; skipped`); continue; }
      out.set(p.id, p);
    } catch (e) {
      log(`pack ${n} not loaded: ${e.message}`);
    }
  }
  return out;
}

module.exports = { loadPack, loadPacks, RENDERERS, FONTS };
