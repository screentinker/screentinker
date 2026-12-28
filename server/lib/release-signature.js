'use strict';

/*
 * The signature that travels with a player package: `<package>.sig.json` beside it, {manifest, sig}, made offline with the release key
 * (ops/release-key.sh). This server only passes it on. It cannot make one, which is the point: the player checks it, so a server that
 * was broken into has no package of its own to offer.
 */
const fs = require('fs'), crypto = require('crypto');

/** The signature for the package at `file`, or null. One that belongs to other bytes is said and left out, not passed on. */
function signatureFor(file, sha256) {
  let s; if (!file) return null;
  try { s = JSON.parse(fs.readFileSync(file + '.sig.json', 'utf8')); } catch { return null; }
  try {
    const of = JSON.parse(s.manifest).sha256;
    if (sha256 && of !== sha256) { complain(file); return null; }
    return { manifest: String(s.manifest), sig: String(s.sig) };
  } catch { return null; }
}
const said = new Set();
function complain(file) { if (!said.has(file)) { said.add(file); console.warn(`[players] ${file}.sig.json is for another file; offered without a signature`); } }

const hashes = new Map();
/** sha256 of a package that has a signature beside it, read once per file as it is now. For the small ones (.ipk, autorun.zip). */
function hashOnce(file) {
  const st = fs.statSync(file), key = `${st.size}|${st.mtimeMs}`, had = hashes.get(file);
  if (had && had.key === key) return had.sha;
  const sha = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); hashes.set(file, { key, sha }); return sha;
}
/** signatureFor, for a caller that does not know the hash. */
function signed(file) { try { return file && fs.existsSync(file + '.sig.json') ? signatureFor(file, hashOnce(file)) : null; } catch { return null; } }

module.exports = { signatureFor, signed, hashOnce };
