'use strict';

/*
 * The one-time setup code for a fresh self-hosted server.
 *
 * The first account on a server becomes its platform admin. Before this, that was whoever reached
 * the setup page first: on a server put on the internet before its operator got to it, a stranger
 * could take the whole instance. Now the first account must also give a code that only someone who
 * can read the server's own log has.
 *
 * - On boot, while the server has no users, a new random code is made (CSPRNG, 3 groups of 4 from
 *   an alphabet with no look-alike characters), only its hash is stored (app_settings), and the
 *   code is printed to the console. Every boot until setup is done prints a new one, so the latest
 *   code in the log is the one that works.
 * - ST_SETUP_CODE presets it for automated installs. It is never printed.
 * - The first registration (password, or single sign-on through POST /api/auth/setup/verify, which
 *   leaves a short-lived signed cookie) must give it. Compared in constant time; wrong codes count
 *   toward a lockout. Once the first account exists the code is deleted.
 * - The lockout is PER CLIENT ADDRESS (10 wrong codes, then 15 minutes), with a much higher ceiling
 *   for the whole server (200 wrong codes in 15 minutes) after which every address that has sent a
 *   wrong code waits and any other address gets a single try (see isLocked). The address is the TCP
 *   peer unless a proxy listed in VIEW_TRUSTED_PROXIES forwarded it (clientAddress). It used to be one counter for every source, so anyone who could reach the server
 *   could lock the owner out of setup, and nothing in the log said so. Each wrong code and each
 *   lock is logged now, with the address (never the code).
 * - Hosted servers (SELF_HOSTED unset) are unchanged, and so is any server that already has users.
 * - Test seam: with NODE_ENV=test and no ST_SETUP_CODE, no code is required, so the many route
 *   tests that register a first account keep working. A test sets ST_SETUP_CODE to exercise this.
 */

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { db } = require('../db/database');
const config = require('../config');
const { envFlag, recognised } = require('./env-flag');

const KEY = 'setup_code_hash';
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no I, L, O, 0, 1
const PROOF_COOKIE = 'st_setup_proof';
const PROOF_TTL_S = 15 * 60;
const MIN_PRESET_LEN = 8;

const normalise = (code) => String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const hashOf = (code) => crypto.createHash('sha256').update('st-setup:' + normalise(code)).digest('hex');
const userCount = () => db.prepare('SELECT COUNT(*) AS n FROM users').get().n;

function generate() {
  let s = '';
  for (let i = 0; i < 12; i++) s += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}

function presetCode() {
  const v = process.env.ST_SETUP_CODE;
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

/** Does this server ask for a setup code at all (before counting users)? */
function enforced() {
  if (!config.selfHosted) return false;
  if (process.env.NODE_ENV === 'test' && !presetCode()) return false;
  return true;
}

/** Is a code needed right now: this server asks for one and nobody has set it up yet. */
function required() {
  return enforced() && userCount() === 0;
}

const stored = () => {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(KEY);
  return row ? row.value : null;
};
function store(hash) {
  db.prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, strftime('%s','now'))
              ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(KEY, hash);
}
function clear() {
  db.prepare('DELETE FROM app_settings WHERE key = ?').run(KEY);
}

function banner(code, log) {
  const line = '='.repeat(62);
  log([
    '', line,
    '  FIRST-RUN SETUP CODE:  ' + code,
    '',
    '  This server has no accounts yet. Open the dashboard and enter',
    '  this code to create the first (administrator) account.',
    '  A new code is printed on every start until setup is done.',
    line, '',
  ].join('\n'));
}

/**
 * Make (or take from ST_SETUP_CODE) the code for a server with no users, or delete a stale one.
 * Called once at boot, and again by check() if the code is somehow missing. Returns the code it
 * printed, or null.
 */
function prepare({ log = console.log } = {}) {
  if (!config.selfHosted) return null;
  if (userCount() > 0) { if (stored()) clear(); return null; }
  if (!enforced()) {
    // The test seam (NODE_ENV=test) must never pass unnoticed on a real server: say so, loudly.
    console.error('[setup] WARNING: NODE_ENV=test, so the FIRST ACCOUNT NEEDS NO SETUP CODE and whoever registers first becomes the administrator. '
      + 'On a real server set NODE_ENV=production (or ST_SETUP_CODE) and restart.');
    return null;
  }
  const preset = presetCode();
  if (preset && normalise(preset).length >= MIN_PRESET_LEN) {
    store(hashOf(preset));
    log('[setup] This server has no accounts yet. The first account needs the setup code from ST_SETUP_CODE.');
    return null;
  }
  if (preset) console.error(`[setup] ST_SETUP_CODE is shorter than ${MIN_PRESET_LEN} letters and digits, so it is not used. A random code is printed below instead.`);
  const code = generate();
  store(hashOf(code));
  banner(code, log);
  return code;
}

// ---- the lockout: per client address, plus a ceiling for the whole server ---------------------

const IP_MAX_FAILS = 10;
const GLOBAL_MAX_FAILS = 200;
const LOCKOUT_MS = 15 * 60 * 1000;
const MAX_TRACKED = 5000;          // addresses remembered; the oldest is forgotten first
const perIp = new Map();           // ip -> { count, lockedUntil }
const all = { count: 0, since: 0, lockedUntil: 0 };   // the whole server, a rolling 15 minutes

const lockedBody = () => ({ status: 429, body: { error: 'Too many wrong setup codes. Wait 15 minutes, or restart the server for a new code.', code: 'setup_code_locked' } });

/*
 * ⚠️ THE CEILING REFUSES ONLY ADDRESSES THAT HAVE FAILED. It used to refuse everyone, so one client
 * (spoofing X-Forwarded-For, or simply owning many addresses) could lock the owner out of setup in
 * seconds. Now, once it trips, an address with a wrong code in the last 15 minutes waits, and an
 * address with none still gets its attempt: the right code is accepted, a wrong one is recorded
 * and that address waits too. A brute force then costs one fresh address per guess against a
 * 12-character code from a 31-letter alphabet (about 59 bits), which stays impractical.
 */
function isLocked(ip, now) {
  const rec = perIp.get(ip);
  if (rec && rec.lockedUntil > now) return true;
  if (all.lockedUntil > now) return !!(rec && now - rec.last < LOCKOUT_MS);
  return false;
}

function recordFailure(ip, now, log) {
  let rec = perIp.get(ip);
  if (!rec) {
    if (perIp.size >= MAX_TRACKED) perIp.delete(perIp.keys().next().value);
    rec = { count: 0, lockedUntil: 0, last: 0 };
    perIp.set(ip, rec);
  }
  rec.count += 1;
  rec.last = now;
  if (now - all.since > LOCKOUT_MS) { all.count = 0; all.since = now; }
  all.count += 1;
  log(`[setup] wrong setup code from ${ip} (${rec.count} of ${IP_MAX_FAILS} before that address is locked out for 15 minutes)`);
  if (rec.count >= IP_MAX_FAILS) {
    rec.count = 0; rec.lockedUntil = now + LOCKOUT_MS;
    log(`[setup] LOCKED: ${IP_MAX_FAILS} wrong setup codes from ${ip}. That address is refused for 15 minutes; other addresses can still use the code. `
      + 'If this was not you, someone else can reach this server before it is set up.');
  }
  if (all.count >= GLOBAL_MAX_FAILS && all.lockedUntil <= now) {
    all.count = 0; all.lockedUntil = now + LOCKOUT_MS;
    log(`[setup] LOCKED for every address that sent a wrong code: ${GLOBAL_MAX_FAILS} wrong setup codes in 15 minutes. Those addresses are refused `
      + 'until the lock ends, and any other address gets one try. Restart the server for a new code, and keep it off the network until it is set up.');
  }
}

function resetLockout() { perIp.clear(); all.count = 0; all.since = 0; all.lockedUntil = 0; }

const sameHash = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length
  && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * The address the lockout is keyed on. ⚠️ NOT req.ip / getClientIp: the app trusts every private
 * address as a proxy (server.js 'trust proxy'), so any LAN client could send a new
 * X-Forwarded-For with every wrong code, never reach the per-address limit, and trip the ceiling.
 * X-Forwarded-For is believed only through the proxies the operator listed in
 * VIEW_TRUSTED_PROXIES (lib/view-access viewerIp, the rule the view-only door and the LAN fence
 * use), plus this server's own signed loopback calls (lib/forwarded-client-ip); otherwise it is
 * the TCP peer.
 */
function clientAddress(req) {
  const forwarded = require('./forwarded-client-ip').verify(req);
  if (forwarded) return forwarded;
  return require('./view-access').viewerIp(req) || 'unknown';
}

/**
 * Null when no code is needed or `code` is right; else { status, body } to send. Wrong and
 * missing codes count toward the lockout of `ip` (clientAddress(req)) and of the whole server.
 */
function check(code, { ip = 'unknown', now = Date.now(), log = console.warn } = {}) {
  if (!required()) return null;
  const who = String(ip || 'unknown');
  if (isLocked(who, now)) return lockedBody();
  let want = stored();
  if (!want) { prepare(); want = stored(); }
  if (!code || !sameHash(hashOf(code), want)) {
    recordFailure(who, now, log);
    return { status: 403, body: {
      error: code ? 'That setup code is not right. Use the latest one in the server log.' : 'Enter the setup code from the server log to create the first account.',
      code: code ? 'setup_code_invalid' : 'setup_code_required',
    } };
  }
  perIp.delete(who);
  return null;
}

/**
 * Boot: say loudly when SELF_HOSTED or HOSTED_INSTANCE holds a value lib/env-flag does not
 * understand, or when neither is set at all (SELF_HOSTED is then off, which is the HOSTED mode: no setup code, and the first account to
 * register becomes the platform admin). Returns the lines it logged.
 */
function warnModeFlags({ env = process.env, log = console.error } = {}) {
  const lines = [];
  for (const name of ['SELF_HOSTED', 'HOSTED_INSTANCE']) {
    if (recognised(env[name])) continue;
    lines.push(`[setup] WARNING: ${name}=${JSON.stringify(String(env[name]))} is not understood, so it counts as OFF. Use true or false (1/0, yes/no and on/off work too).`);
  }
  // Neither flag set at all (a bare docker run of an image without SELF_HOSTED, a forgotten
  // .env): hosted mode, which nothing else would tell the operator. The hosted cloud sets
  // HOSTED_INSTANCE=true explicitly, so it never sees this.
  if (env.SELF_HOSTED === undefined && env.HOSTED_INSTANCE === undefined) {
    lines.push('[setup] WARNING: neither SELF_HOSTED nor HOSTED_INSTANCE is set, so this server runs in HOSTED mode.');
  }
  if (lines.length && !envFlag(env.SELF_HOSTED)) {
    lines.push('[setup] WARNING: this server is NOT in self-hosted mode: the first account needs no setup code and becomes the platform administrator. '
      + 'Set SELF_HOSTED=true and restart.');
  }
  for (const l of lines) log(l);
  return lines;
}

/** The first account now exists: the code has done its job. */
function consume() {
  clear();
}

// ---- single sign-on: the code is checked first, and a signed cookie carries the result --------

function proofToken() {
  return jwt.sign({ typ: 'setup-proof', h: stored() }, config.jwtSecret, { expiresIn: PROOF_TTL_S, algorithm: 'HS256' });
}

function setProofCookie(req, res) {
  const secure = req.protocol === 'https';
  // SameSite=None on https: a SAML response arrives as a cross-site POST (the same as st_saml_tx).
  res.cookie(PROOF_COOKIE, proofToken(), { httpOnly: true, secure, sameSite: secure ? 'none' : 'lax', maxAge: PROOF_TTL_S * 1000, path: '/api/auth' });
}

/** Null when no code is needed or the request carries a valid proof; else { status, body }. */
function checkProof(rawCookie) {
  if (!required()) return null;
  const refused = { status: 403, body: { error: 'Enter the setup code from the server log to create the first account.', code: 'setup_code_required' } };
  if (!rawCookie) return refused;
  try {
    const d = jwt.verify(rawCookie, config.jwtSecret, { algorithms: ['HS256'] });
    if (d.typ !== 'setup-proof' || !sameHash(d.h, stored())) return refused;
    return null;
  } catch { return refused; }
}

module.exports = { prepare, required, enforced, check, clientAddress, consume, warnModeFlags, resetLockout, IP_MAX_FAILS, GLOBAL_MAX_FAILS, setProofCookie, checkProof, PROOF_COOKIE, generate, normalise, _hashOf: hashOf };
