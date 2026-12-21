'use strict';

/*
 * Credentials, derived rather than stored (the TimeTinker pattern).
 *
 * The plugin keeps ONE random 32-byte secret in its data directory (secret.key, mode 0600). An
 * experience's codes are
 *
 *     htd_<experience id, 32 hex>_<HMAC(secret, "display|" + id + "|" + rotation), 24 chars>   screens
 *     htp_<experience id, 32 hex>_<HMAC(secret, "join|" + id + "|" + rotation), 24 chars>      phones (QR)
 *
 * so nothing secret is stored per experience, and "rotate" (bump the rotation number) revokes every
 * printed QR code or configured widget at once. Display and participation codes rotate separately:
 * a leaked guest QR code is rotated without reconfiguring every screen.
 *
 * Secret Santa claim codes are different: random 128-bit values, given to one person each, stored
 * only as SHA-256 hashes.
 *
 * A guest's session id is chosen by their browser (random), and stored only as a hash keyed by the
 * experience, so it cannot be followed from one experience to another.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CODE_RE = /^(htd|htp)_([0-9a-f]{32})_([A-Za-z0-9_-]{24})$/;
const CLAIM_RE = /^hts_[A-Za-z0-9_-]{22}$/;
const SESSION_RE = /^g_[A-Za-z0-9_-]{16,43}$/;
const PURPOSE = Object.freeze({ htd: 'display', htp: 'join' });

function loadOrCreateSecret(dir) {
  const file = path.join(dir, 'secret.key');
  try {
    const b = fs.readFileSync(file);
    if (b.length === 32) return b;
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const s = crypto.randomBytes(32);
  // wx: never overwrite one another process just wrote.
  try { fs.writeFileSync(file, s, { mode: 0o600, flag: 'wx' }); } catch (e) {
    if (e.code === 'EEXIST') { const b = fs.readFileSync(file); if (b.length === 32) return b; }
    throw e;
  }
  return s;
}

function createCodes(secret) {
  const mac = (purpose, expId, rotation) => crypto.createHmac('sha256', secret)
    .update(`${purpose}|${expId}|${rotation}`).digest('base64url').slice(0, 24);
  const compact = (id) => id.replace(/-/g, '');
  const expand = (h) => `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;

  return {
    /** The code for an experience: purpose 'display' | 'join'. */
    make(purpose, expId, rotation) {
      const prefix = purpose === 'display' ? 'htd' : 'htp';
      return `${prefix}_${compact(expId)}_${mac(purpose, expId, rotation)}`;
    },
    /** -> { purpose, expId, macPart } or null. Shape only: verify() checks it. */
    parse(code) {
      const m = typeof code === 'string' ? CODE_RE.exec(code.trim()) : null;
      if (!m) return null;
      return { purpose: PURPOSE[m[1]], expId: expand(m[2]), macPart: m[3] };
    },
    /** Constant-time check of a parsed code against the experience's current rotation. */
    verify(parsed, rotation) {
      if (!parsed) return false;
      const want = Buffer.from(mac(parsed.purpose, parsed.expId, rotation));
      const got = Buffer.from(parsed.macPart);
      return want.length === got.length && crypto.timingSafeEqual(want, got);
    },
  };
}

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const newClaimCode = () => 'hts_' + crypto.randomBytes(16).toString('base64url');
const isClaimCode = (s) => typeof s === 'string' && CLAIM_RE.test(s);
const isSessionId = (s) => typeof s === 'string' && SESSION_RE.test(s);
/** A guest session, as stored: a hash keyed by the experience. */
const sessionKey = (expId, sid) => sha(`session|${expId}|${sid}`).slice(0, 32);

module.exports = { loadOrCreateSecret, createCodes, newClaimCode, isClaimCode, isSessionId, sessionKey, sha, CODE_RE };
