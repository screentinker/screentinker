'use strict';
// The QR code of a meeting-room code, drawn by the signer itself. Without the library the badge simply has no QR code.
let lib = null; for (const p of ['qrcode', '../server/node_modules/qrcode']) if (!lib) try { lib = require(p); } catch { /* next */ }
/** The same picture the server draws (server/lib/screen-share.js pushCode), or null. */
exports.png = async (text) => { try { return lib && await lib.toDataURL(text, { margin: 1, width: 220, errorCorrectionLevel: 'M' }); } catch { return null; } };
