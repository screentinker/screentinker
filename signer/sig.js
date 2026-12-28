'use strict';
// ECDSA P-256 / SHA-256, raw r||s, over an exact string. One label per purpose, so a
// signature made for one thing can never be used as another.
const c = require('crypto');
const CTX = { playlist: 'st-playlist/1\n', cert: 'st-signer-cert/1\n', note: 'st-statement/1\n', update: 'st-update/1\n', move: 'st-move/1\n', command: 'st-command/1\n', page: 'st-page/1\n', code: 'st-widget-code/1\n', browser: 'st-browser/1\n', proof: 'st-browser-proof/1\n' };
const enc = 'ieee-p1363';
const pub = (k) => (typeof k === 'string' ? c.createPublicKey(k) : k);
exports.kid = (k) => c.createHash('sha256').update(pub(k).export({ type: 'spki', format: 'der' })).digest('hex').slice(0, 16);
exports.sign = (ctx, s, key) => c.sign('sha256', Buffer.from(CTX[ctx] + s), typeof key === 'string' ? { key, dsaEncoding: enc } : { key, dsaEncoding: enc }).toString('base64');
exports.verify = (ctx, s, sig, key) => { try { return typeof s === 'string' && c.verify('sha256', Buffer.from(CTX[ctx] + s), { key: pub(key), dsaEncoding: enc }, Buffer.from(sig, 'base64')); } catch { return false; } };
/** A customer's public tag: lets a note name one customer without publishing their id. */
exports.orgTag = (id) => c.createHash('sha256').update('st-org/1\n' + id).digest('hex').slice(0, 16);
exports.newKey = () => c.generateKeyPairSync('ec', { namedCurve: 'P-256', privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
