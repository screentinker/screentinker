'use strict';

// Addresses from a dual-stack socket (or a proxy in front of one) may arrive as an IPv4-mapped
// IPv6 literal, e.g. `::ffff:192.168.1.10`. Callers that store, compare or key on a client address
// want the plain IPv4 form so it matches IPv4 rows and CIDRs; real IPv6 addresses are left alone.
const V4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

function normaliseIp(ip) {
  const s = String(ip || '');
  return /^::ffff:/i.test(s) && V4.test(s.slice(7)) ? s.slice(7) : s;
}

module.exports = { normaliseIp };
