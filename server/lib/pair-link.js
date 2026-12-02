'use strict';

/*
 * #962: connect a screen by scanning a QR code instead of typing its pairing code.
 *
 * The pairing screen keeps its 6-digit code and, beside it, shows a QR code of a dashboard deep link
 * (`<origin>/app#/pair?code=<code>`). Scanning it opens the dashboard's pair dialog with the code
 * already filled in; the signed-in person still has to choose the workspace and press Pair. The
 * link never pairs anything by itself: POST /api/provision/pair, with its rate limit and lockout,
 * stays the only way a screen is claimed.
 *
 * ⚠️ NOTHING NEW IS DISCLOSED. The QR encodes the code that is already on the screen in large type,
 * plus this server's public address. Like Identify (lib/identify.js), the QR travels to the player
 * as module rows of '0'/'1', so every player can draw it with the grid renderer it already has.
 * GET /api/provision/pair-qr.png serves the same link as an image for players that cannot draw a
 * grid; it does not look the code up, so it is no oracle for which codes exist.
 */

const identify = require('./identify');

const CODE_RE = /^[0-9]{6}$/;

/** True for a well-formed pairing code: exactly six ASCII digits, as a string. */
function isValidCode(code) {
  return typeof code === 'string' && CODE_RE.test(code);
}

/** The dashboard deep link for `code` on `origin`, or '' when either is unusable. */
function pairUrl(code, origin) {
  if (!isValidCode(code)) return '';
  const base = identify.resolveOrigin(origin);   // APP_URL fallback; never loopback (a phone can't reach it)
  if (!base) return '';
  return `${base}/app#/pair?code=${code}`;
}

/**
 * What a player is sent beside its pairing code: { url, qr: { size, rows } }, or null when there is
 * no usable public origin or the code is malformed (the screen then shows the code alone).
 */
function buildPairLink(code, origin) {
  const url = pairUrl(code, origin);
  if (!url) return null;
  try {
    return { url, qr: identify.qrRows(url) };
  } catch (_) {
    return null;
  }
}

/** Same as buildPairLink, for a player socket (the origin it reached us on, or APP_URL). */
function forSocket(code, handshake) {
  try {
    return buildPairLink(code, identify.originFromHandshake(handshake));
  } catch (_) {
    return null;
  }
}

module.exports = { CODE_RE, isValidCode, pairUrl, buildPairLink, forSocket };
