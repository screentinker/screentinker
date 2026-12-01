'use strict';

/*
 * #964: "Identify" a screen, like Windows' Identify displays. The screen covers itself for a few
 * seconds with its own name and a QR code that opens its page in the dashboard, so someone standing
 * in front of a wall of panels can tell which one is which.
 *
 * ⚠️ THE PAYLOAD IS BUILT HERE, NEVER TAKEN FROM THE CALLER. The name, the link and the QR are what
 * the screen puts up in front of the public, so a caller only chooses how long it stays up. A
 * caller-supplied `name` or `url` is dropped, which is also why a player never has to know its own
 * name or this server's public address.
 *
 * The QR travels as module rows ('0'/'1' strings), not an image: every player can draw a grid of
 * squares (a div grid, an Android Bitmap, a QML Repeater), none has to decode a PNG or carry a QR
 * library, and qrcode's create() is synchronous, so deliverCommand stays synchronous too.
 */

const QRCode = require('qrcode');

const DURATION_MIN = 3;
const DURATION_MAX = 60;
const DURATION_DEFAULT = 10;

function clampDuration(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return DURATION_DEFAULT;
  return Math.min(DURATION_MAX, Math.max(DURATION_MIN, Math.round(n)));
}

function isLoopbackOrigin(origin) {
  try {
    const host = new URL(origin).hostname.replace(/^\[|\]$/g, '');
    return host === 'localhost' || host === '::1' || /^127\./.test(host);
  } catch (_) {
    return true;
  }
}

/**
 * The origin to link to: the caller's (a route passes publicOrigin(req)), else APP_URL. A loopback
 * origin is dropped, because a phone scanning the screen can never reach "localhost".
 */
function resolveOrigin(origin) {
  const o = String(origin || process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(o) || isLoopbackOrigin(o)) return '';
  return o;
}

/** QR module rows for `text`, error correction M. */
function qrRows(text) {
  const qr = QRCode.create(String(text), { errorCorrectionLevel: 'M' });
  const size = qr.modules.size;
  const data = qr.modules.data;
  const rows = [];
  for (let y = 0; y < size; y++) {
    let row = '';
    for (let x = 0; x < size; x++) row += data[y * size + x] ? '1' : '0';
    rows.push(row);
  }
  return { size, rows };
}

/**
 * Build the payload sent to the screen.
 * @param {{id:string, name?:string}} device
 * @param {object} callerPayload  only duration_sec is read
 * @param {string} [origin]       public origin of this server, when the caller knows it
 */
function buildPayload(device, callerPayload, origin) {
  const p = callerPayload || {};
  const out = {
    name: String((device && device.name) || (device && device.id) || ''),
    duration_sec: clampDuration(p.duration_sec),
  };
  const base = resolveOrigin(origin);
  if (base && device && device.id) {
    out.url = `${base}/app#/device/${encodeURIComponent(device.id)}`;
    try { out.qr = qrRows(out.url); } catch (_) { /* the name alone still identifies the screen */ }
  }
  return out;
}

/** What a caller may send: nothing, or a numeric duration_sec. */
function validate(payload) {
  const p = payload || {};
  if (typeof p !== 'object' || Array.isArray(p)) return { ok: false, error: 'identify: payload must be an object' };
  if (p.duration_sec !== undefined && p.duration_sec !== null && !Number.isFinite(Number(p.duration_sec))) {
    return { ok: false, error: 'identify: duration_sec must be a number' };
  }
  return { ok: true };
}

/**
 * The public origin as seen by a socket connection (the dashboard socket has no Express req).
 * Same shape lib/screen-share.js uses for a player's handshake.
 */
function originFromHandshake(handshake) {
  try {
    const { publicOrigin } = require('./public-origin');
    const h = (handshake && handshake.headers) || {};
    const fwd = String(h['x-forwarded-proto'] || '').split(',')[0].trim();
    const fakeReq = { get: (n) => h[String(n).toLowerCase()], protocol: (handshake && handshake.secure) || fwd === 'https' ? 'https' : 'http' };
    return publicOrigin(fakeReq);
  } catch (_) {
    return '';
  }
}

module.exports = {
  DURATION_MIN, DURATION_MAX, DURATION_DEFAULT,
  clampDuration, resolveOrigin, qrRows, buildPayload, validate, originFromHandshake,
};
