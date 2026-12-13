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
 * - Hosted servers (SELF_HOSTED unset) are unchanged, and so is any server that already has users.
 * - Test seam: with NODE_ENV=test and no ST_SETUP_CODE, no code is required, so the many route
 *   tests that register a first account keep working. A test sets ST_SETUP_CODE to exercise this.
 */

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { db } = require('../db/database');
const config = require('../config');
const lockout = require('./login-lockout');

const KEY = 'setup_code_hash';
const LOCK_KEY = '__setup_code__';           // one counter for the server: there is no account yet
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

const sameHash = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length
  && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * Null when no code is needed or `code` is right; else { status, body } to send. Wrong and
 * missing codes count toward the lockout.
 */
function check(code) {
  if (!required()) return null;
  if (lockout.isLocked(LOCK_KEY)) {
    return { status: 429, body: { error: 'Too many wrong setup codes. Wait 15 minutes, or restart the server for a new code.', code: 'setup_code_locked' } };
  }
  let want = stored();
  if (!want) { prepare(); want = stored(); }
  if (!code || !sameHash(hashOf(code), want)) {
    lockout.recordFailure(LOCK_KEY);
    return { status: 403, body: {
      error: code ? 'That setup code is not right. Use the latest one in the server log.' : 'Enter the setup code from the server log to create the first account.',
      code: code ? 'setup_code_invalid' : 'setup_code_required',
    } };
  }
  lockout.reset(LOCK_KEY);
  return null;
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

module.exports = { prepare, required, enforced, check, consume, setProofCookie, checkProof, PROOF_COOKIE, generate, normalise, _hashOf: hashOf };
