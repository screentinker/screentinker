'use strict';

/*
 * #993: lockout for directory (LDAP / Active Directory) sign-ins.
 *
 * WHY THIS IS NOT lib/login-lockout.js. That one protects OUR password hashes and is keyed on a
 * user id, with a fixed lock after 10 failures. Here every failed attempt also lands in the
 * CUSTOMER'S directory, which keeps its own counter and locks the account there: for everything the
 * person uses, not only for us. A brute force through our login page would therefore be a
 * denial-of-service against the customer's staff. So this lockout has to trip FIRST, which shapes it:
 *
 *   - a SLIDING WINDOW, not "N failures then a fixed lock". Active Directory counts failures inside
 *     its "reset account lockout counter after" window. A fixed lock that expires and then allows N
 *     more would let 2N land inside one AD window. With a sliding window, no more than `max` attempts
 *     ever reach the directory inside `window`, so an admin who sets max below AD's threshold and the
 *     window at or above AD's reset time is guaranteed to trip first.
 *   - per-provider settings (max attempts, window), because the directory's policy is the customer's.
 *   - keyed on the typed address AND on the directory entry's DN (when one was found), so every
 *     spelling that reaches one directory account shares one counter.
 *   - and per client IP across all addresses, so one source cannot spray a little at everyone.
 *
 * The response to a locked attempt is identical to a wrong password (routes/auth.js), so this is not
 * an oracle for which accounts exist.
 *
 * In memory, like the other lockouts here. A restart forgives the counters; the per-IP request
 * limit in server.js still applies. Keys from typed addresses are attacker-chosen, so the map is
 * bounded: expired entries are swept, and past MAX_KEYS the oldest key is dropped. Dropping a key
 * forgets its count, which is why the per-IP failure limit and the per-IP request limit sit beside it.
 */

const MAX_KEYS = 100000;
const IP_MAX = 20;                         // failed directory sign-ins per client IP...
const IP_WINDOW_MS = 15 * 60 * 1000;       // ...per 15 minutes, across every address

const failures = new Map();                // key -> [failure timestamps, oldest first]

function fresh(key, windowMs, now) {
  const list = failures.get(key);
  if (!list) return [];
  const kept = list.filter((t) => t > now - windowMs);
  if (kept.length) failures.set(key, kept); else failures.delete(key);
  return kept;
}

function isLocked(key, { max, windowMs }, now = Date.now()) {
  return fresh(key, windowMs, now).length >= max;
}

function recordFailure(key, { windowMs }, now = Date.now()) {
  const list = fresh(key, windowMs, now);
  list.push(now);
  failures.delete(key);           // re-insert, so Map order is "least recently failed first"
  failures.set(key, list);
  if (failures.size > MAX_KEYS) {
    for (const k of failures.keys()) {
      if (failures.size <= MAX_KEYS) break;
      failures.delete(k);
    }
  }
  return list.length;
}

function reset(key) { failures.delete(key); }

/*
 * ⚠️ RESERVE BEFORE THE ROUND TRIP, not record after it.
 *
 * Checking "is it locked?" and recording the failure only once the directory had answered was a
 * check-then-act race: ten parallel requests for one account all saw zero failures, all ten binds
 * reached the directory, and the customer's AD locked the real account. So an attempt is counted
 * the moment it is allowed (synchronously, with no await between the check and the count), and
 * refunded if it turns out not to have been a failure. tryReserve returns a token for refund(), or
 * null when the key is locked.
 */
function tryReserve(key, policy, now = Date.now()) {
  if (isLocked(key, policy, now)) return null;
  recordFailure(key, policy, now);
  return { key, t: now };
}

/** Give back one reserved attempt (a success, or an attempt that never reached the directory). */
function refund(token) {
  if (!token) return;
  const list = failures.get(token.key);
  if (!list) return;
  const i = list.lastIndexOf(token.t);
  if (i !== -1) list.splice(i, 1);
  if (!list.length) failures.delete(token.key);
}

/*
 * And at most ONE attempt in flight per account (typed address, and directory DN). A second one
 * arriving while the first is still talking to the directory is refused without contacting it, so
 * parallel requests cannot race the window either. Bounded by the number of requests in progress.
 */
const inFlight = new Set();
function claim(key) {
  if (inFlight.has(key)) return false;
  inFlight.add(key);
  return true;
}
function release(key) { inFlight.delete(key); }

/** The settings of one provider, as the lockout needs them. */
function policyFor(cfg) {
  return {
    max: Math.max(1, Number(cfg && cfg.max_attempts) || 3),
    windowMs: Math.max(5, Number(cfg && cfg.window_minutes) || 30) * 60 * 1000,
  };
}
const IP_POLICY = Object.freeze({ max: IP_MAX, windowMs: IP_WINDOW_MS });

const keys = {
  account: (providerId, email) => `acct:${providerId}:${String(email).trim().toLowerCase()}`,
  dn: (providerId, dn) => `dn:${providerId}:${String(dn).toLowerCase().replace(/\s*([,=+])\s*/g, '$1')}`,
  ip: (ip) => `ip:${ip}`,
};

// Sweep entries nobody revisits, so a burst of one-off keys does not sit in memory for a day.
setInterval(() => {
  const now = Date.now();
  for (const [k, list] of failures) {
    if (!list.length || list[list.length - 1] < now - 24 * 60 * 60 * 1000) failures.delete(k);
  }
}, 10 * 60 * 1000).unref();

module.exports = { isLocked, recordFailure, reset, tryReserve, refund, claim, release, policyFor, keys, IP_POLICY, IP_MAX, IP_WINDOW_MS, MAX_KEYS, _size: () => failures.size };
