'use strict';

/*
 * One reading of an on/off environment variable for the whole server.
 *
 * On: 1, true, yes, on (any case, surrounding spaces ignored). Off: unset, empty, 0, false, no, off.
 * Anything else is also off, and recognised() says it was not understood, so boot can say so.
 *
 * ⚠️ WHY ONE PARSER. Flags used to be read one way each: SELF_HOSTED only as the exact string
 * "true", others as true/1, others as true/1/yes. SELF_HOSTED=1 or SELF_HOSTED=True therefore ran
 * the HOSTED mode without a word: no first-run setup code, so whoever registered first became the
 * platform admin. One list of spellings, and a loud line at boot for a value it does not know.
 */

const ON = ['1', 'true', 'yes', 'on'];
const OFF = ['', '0', 'false', 'no', 'off'];

const norm = (value) => String(value == null ? '' : value).trim().toLowerCase();

/** True for 1/true/yes/on in any case; false for everything else, unset included. */
function envFlag(value) {
  return ON.includes(norm(value));
}

/** False only for a value that is set but is neither an "on" nor an "off" spelling. */
function recognised(value) {
  if (value === undefined || value === null) return true;
  const s = norm(value);
  return ON.includes(s) || OFF.includes(s);
}

/** The names in `names` whose value in `env` is set but not understood. */
function unrecognised(names, env = process.env) {
  return names.filter((n) => !recognised(env[n]));
}

module.exports = { envFlag, recognised, unrecognised, ON, OFF };
