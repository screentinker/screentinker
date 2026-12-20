'use strict';

/*
 * Credentials. Two kinds:
 *
 *  - DERIVED codes (submission and display codes on QR codes and screens): HMAC of the plugin's own
 *    secret, the purpose, the campaign id and the campaign's rotation counter. Nothing is stored, and
 *    bumping the rotation revokes every printed code for that campaign at once. They are bearer
 *    credentials for LOW-privilege, fenced actions: submit to one campaign, read its public feed.
 *
 *  - RANDOM secrets shown once (submission receipts, challenge coin claim codes): 128 bits from the
 *    CSPRNG, stored only as SHA-256. A public coin serial never grants anything.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SECRET_FILE = 'secret.key';

function loadOrCreateSecret(dir) {
  const p = path.join(dir, SECRET_FILE);
  try {
    const raw = fs.readFileSync(p);
    if (raw.length >= 32) return raw.subarray(0, 32);
  } catch { /* create below */ }
  const secret = crypto.randomBytes(32);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // wx: never overwrite a secret another process just wrote.
  try { fs.writeFileSync(p, secret, { mode: 0o600, flag: 'wx' }); } catch (e) {
    if (e.code === 'EEXIST') return fs.readFileSync(p).subarray(0, 32);
    throw e;
  }
  return secret;
}

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const PREFIX = Object.freeze({ submit: 'tts', display: 'ttd' });
const CODE_RE = /^(tts|ttd)_([0-9a-f]{32})_([A-Za-z0-9_-]{32})$/;

function createCodes(secret) {
  function mac(purpose, campaignId, rotation) {
    return b64url(crypto.createHmac('sha256', secret).update(`${purpose}|${campaignId}|${rotation}`).digest()).slice(0, 32);
  }
  /* Campaign ids are UUIDs; the code carries them without dashes so it stays URL-safe and short. */
  function make(purpose, campaignId, rotation) {
    return `${PREFIX[purpose]}_${campaignId.replace(/-/g, '')}_${mac(purpose, campaignId, rotation)}`;
  }
  /* -> { purpose, campaignId, mac } or null. Shape only; verify() checks the MAC. */
  function parse(code) {
    if (typeof code !== 'string' || code.length > 80) return null;
    const m = CODE_RE.exec(code);
    if (!m) return null;
    const h = m[2];
    const campaignId = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    return { purpose: m[1] === 'tts' ? 'submit' : 'display', campaignId, mac: m[3] };
  }
  function verify(parsed, rotation) {
    if (!parsed) return false;
    const want = Buffer.from(mac(parsed.purpose, parsed.campaignId, rotation));
    const got = Buffer.from(parsed.mac);
    return want.length === got.length && crypto.timingSafeEqual(want, got);
  }
  return { make, parse, verify };
}

/* A random secret shown once: receipts look like TT-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX (Crockford base32). */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function randomCode(groups = 6, prefix = 'TT') {
  const bytes = crypto.randomBytes(groups * 4);
  const parts = [];
  for (let g = 0; g < groups; g++) {
    let s = '';
    for (let i = 0; i < 4; i++) s += ALPHABET[bytes[g * 4 + i] & 31];
    parts.push(s);
  }
  return `${prefix}-${parts.join('-')}`;    // 6 groups x 4 chars x 5 bits = 120 bits
}
/* Case and separators do not matter when a person types a code back. */
function normaliseCode(s) {
  if (typeof s !== 'string' || s.length > 80) return '';
  return s.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}
const hashCode = (s) => crypto.createHash('sha256').update('tt-code|' + normaliseCode(s)).digest('hex');

/* A participant's browser key (random, from the page) is kept only as a keyed hash. */
function hashParticipantKey(secret, campaignId, key) {
  return crypto.createHmac('sha256', secret).update(`participant|${campaignId}|${key}`).digest('hex');
}
const PARTICIPANT_KEY_RE = /^[A-Za-z0-9_-]{22,64}$/;

module.exports = {
  loadOrCreateSecret, createCodes, randomCode, normaliseCode, hashCode, hashParticipantKey,
  PARTICIPANT_KEY_RE, CODE_RE,
};
