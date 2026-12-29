'use strict';

/*
 * #993: sign in against an organization's own Active Directory or LDAP directory.
 *
 * A third kind of organization identity provider (org_sso_providers.kind = 'ldap'), next to OIDC and
 * SAML. The person types their work address and their directory password on our login page; this
 * module checks that password against the directory, and routes/auth.js then runs the SAME
 * post-login path as the other two kinds (completeFederatedLogin), so domain confinement, SSO-only,
 * account linking, org membership and the removal tombstones are written once.
 *
 * The flow is the usual "search, then bind as the user":
 *
 *   1. connect over TLS (LDAPS, or LDAP upgraded with StartTLS before anything is sent)
 *   2. bind as the organization's service account
 *   3. search for exactly one entry matching the configured filter, the typed address escaped
 *      into it per RFC 4515
 *   4. optionally require membership of one group
 *   5. bind as that entry's DN with the typed password, on a SEPARATE connection
 *
 * Library: ldapts (MIT). Not ldapjs, which is decommissioned.
 *
 * Security properties this module owns (each has a test in test/ldap-auth.test.js):
 *
 *   - TLS is required. ldap:// is accepted only with StartTLS, and a server that refuses StartTLS
 *     fails the sign-in rather than continuing in clear text. Certificates are always verified.
 *   - An EMPTY password is refused before any connection is opened. Active Directory treats a
 *     simple bind with a DN and an empty password as an anonymous bind and answers SUCCESS, so
 *     without this anyone could sign in as anyone.
 *   - Search filters are built only by escaping the typed value (escapeFilterValue). No DN is ever
 *     built from user input: the DN we bind as is the one the directory returned.
 *   - The directory host is vetted like any other outbound address (lib/ssrf-guard.js): a private
 *     or loopback address needs OUTBOUND_ALLOW_HOSTS or OUTBOUND_ALLOW_PRIVATE, and the socket is
 *     pinned to the address that was vetted, so DNS rebinding cannot move it afterwards.
 *   - Every connect and every operation has a timeout, and the whole sign-in has a deadline.
 *   - Failures come back as a small set of codes. The directory's own error text never leaves this
 *     module towards a client, because a tenant-chosen host's answers are an information leak.
 *
 * Lockout and rate limiting are NOT here: they need the client IP and the audit log, so they live
 * with the route (lib/ldap-lockout.js, routes/auth.js).
 */

const net = require('net');
const tls = require('tls');
const dns = require('dns').promises;
const crypto = require('crypto');
const ssrf = require('./ssrf-guard');

const CONNECT_TIMEOUT_MS = 5000;      // TCP (and, for ldaps, the TLS handshake)
const OPERATION_TIMEOUT_MS = 8000;    // each bind, search, StartTLS exchange
const DEADLINE_MS = 20000;            // the whole sign-in, whatever happens inside it
const MAX_PASSWORD_LENGTH = 1024;

const DEFAULTS = Object.freeze({
  starttls: false,
  search_filter: '(mail={{email}})',
  email_attribute: 'mail',
  name_attribute: 'displayName',
  group_dn: '',
  // Our lockout must trip BEFORE the directory's own: see docs/sso-setup.md. 3 failures in 30
  // minutes stays under Active Directory's common thresholds (5 to 10) and its default
  // "reset counter after" (10 to 30 minutes).
  max_attempts: 3,
  window_minutes: 30,
});

/* ───────────── escaping ───────────── */

/**
 * RFC 4515 section 3: a value inside a search filter. The five characters the grammar reserves
 * (NUL, `(`, `)`, `*`, `\`) are escaped as \XX, and so is every other control character, so no
 * input can close the filter early, add a clause, or turn an equality match into a wildcard.
 */
function escapeFilterValue(value) {
  return String(value).replace(/[\u0000-\u001f\u007f()*\\]/g,
    (c) => `\\${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
}

/**
 * RFC 4514: a value inside a distinguished name. Unused by the sign-in itself (it binds as the DN
 * the directory returns, never one built from input), kept and tested so that anything that does
 * build a DN later has the right tool next to the filter one.
 */
function escapeDnValue(value) {
  let s = String(value).replace(/[\\,+"<>;=]/g, (c) => `\\${c}`).replace(/\u0000/g, '\\00');
  if (/^[ #]/.test(s)) s = `\\${s}`;
  if (/ $/.test(s)) s = `${s.slice(0, -1)}\\ `;
  return s;
}

/* ───────────── configuration ───────────── */

const ATTR_RE = /^(?:[A-Za-z][A-Za-z0-9-]{0,63}|\d+(?:\.\d+)+)$/;
const EMAIL_RE = /^[^\s@\u0000-\u001f\u007f]{1,64}@[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/;

/** The placeholders a filter template may use, and what fills them. */
function placeholderValues(email) {
  const at = email.lastIndexOf('@');
  return { email, username: email.slice(0, at) };
}

/** Is this filter template something we can safely fill in? Returns an error string or null. */
function filterTemplateError(tpl) {
  const s = String(tpl || '');
  if (!s || s.length > 512) return 'The search filter is required (at most 512 characters).';
  if (s[0] !== '(' || s[s.length - 1] !== ')') return 'The search filter must be wrapped in parentheses, for example (mail={{email}}).';
  if (!/\{\{(email|username)\}\}/.test(s)) return 'The search filter must contain {{email}} or {{username}}.';
  if (/\{\{(?!(email|username)\}\})/.test(s)) return 'The search filter may use only {{email}} and {{username}}.';
  let depth = 0;
  for (const c of s.replace(/\\[0-9a-fA-F]{2}/g, '')) {
    if (c === '(') depth += 1;
    else if (c === ')') { depth -= 1; if (depth < 0) break; }
  }
  if (depth !== 0) return 'The search filter has unbalanced parentheses.';
  return null;
}

/** Fill a template with ESCAPED values. Only these two placeholders exist. */
function buildFilter(tpl, email) {
  const v = placeholderValues(String(email));
  return String(tpl).replace(/\{\{(email|username)\}\}/g, (_, k) => escapeFilterValue(v[k]));
}

/**
 * Parse and check a directory URL. TLS is REQUIRED: ldaps://, or ldap:// with StartTLS.
 * Returns { url, host, port, secure } or { error }.
 */
function parseDirectoryUrl(raw, starttls) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { return { error: 'The server URL is not valid. Use ldaps://host:636 or ldap://host:389 with StartTLS.' }; }
  if (u.protocol !== 'ldaps:' && u.protocol !== 'ldap:') return { error: 'The server URL must start with ldaps:// or ldap://.' };
  if (u.username || u.password) return { error: 'Put the service account in "Bind DN", not in the URL.' };
  if ((u.pathname && u.pathname !== '/') || u.search || u.hash) return { error: 'The server URL is only a scheme, a host and a port.' };
  if (!u.hostname) return { error: 'The server URL needs a host.' };
  const secure = u.protocol === 'ldaps:';
  if (!secure && !starttls) {
    return { error: 'A plain ldap:// connection would send passwords in clear text. Use ldaps://, or turn on StartTLS.' };
  }
  if (secure && starttls) return { error: 'StartTLS is for ldap:// URLs. An ldaps:// URL is already encrypted; turn StartTLS off.' };
  const port = u.port ? Number(u.port) : (secure ? 636 : 389);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const shown = net.isIP(host) === 6 ? `[${host}]` : host;
  return { url: `${u.protocol}//${shown}:${port}`, host, port, secure };
}

const MAX_CA_LENGTH = 64 * 1024;   // four certificates with long chains fit in a fraction of this
const PEM_BEGIN = '-----BEGIN CERTIFICATE-----';
const PEM_END = '-----END CERTIFICATE-----';

/**
 * PEM certificates (up to four), each parsed to prove it is one. Returns { pem } or { error }.
 *
 * Split with indexOf, not a regex: a lazy `[\s\S]+?` between the markers backtracks polynomially on
 * input that repeats the BEGIN marker (CodeQL js/polynomial-redos). Each body is checked with one
 * flat character class, and the whole input is capped first, so this is linear in the input.
 */
function normaliseCa(raw) {
  const s = String(raw || '').trim();
  if (!s) return { pem: '' };
  const tooMany = { error: 'The CA certificate must be one to four PEM certificates (-----BEGIN CERTIFICATE-----).' };
  if (s.length > MAX_CA_LENGTH) return tooMany;
  const blocks = [];
  for (let i = s.indexOf(PEM_BEGIN); i !== -1; i = s.indexOf(PEM_BEGIN, i)) {
    const bodyStart = i + PEM_BEGIN.length;
    const end = s.indexOf(PEM_END, bodyStart);
    if (end === -1) return { error: 'The CA certificate could not be read. Paste it in PEM form.' };
    const body = s.slice(bodyStart, end);
    if (!/^[A-Za-z0-9+/=\s]+$/.test(body)) return { error: 'The CA certificate could not be read. Paste it in PEM form.' };
    blocks.push(`${PEM_BEGIN}${body}${PEM_END}`);
    if (blocks.length > 4) return tooMany;
    i = end + PEM_END.length;
  }
  if (!blocks.length) return tooMany;
  try { for (const b of blocks) new crypto.X509Certificate(b); } catch { return { error: 'The CA certificate could not be read. Paste it in PEM form.' }; }
  return { pem: blocks.join('\n') };
}

function intIn(v, lo, hi, dflt) {
  if (v === undefined || v === null || v === '') return dflt;
  const n = Number(v);
  return Number.isInteger(n) && n >= lo && n <= hi ? n : NaN;
}

/**
 * Validate a full configuration (create, or an update merged onto the stored one).
 * Returns { config } (the non-secret part, as stored in ldap_config) or { error }.
 * The bind password is NOT part of this: it is stored separately, encrypted.
 */
function validateConfig(input) {
  const b = input || {};
  const starttls = b.starttls === true || b.starttls === 1 || b.starttls === '1' || b.starttls === 'true';
  const u = parseDirectoryUrl(b.url, starttls);
  if (u.error) return { error: u.error };
  // A literal address is vetted now, so an obviously internal target is refused at save time. A
  // name is vetted when it is used (it may not resolve yet, and it may change).
  if (net.isIP(u.host) && ssrf.isBlockedFor(u.host, u.host)) {
    return { error: `The server address is not allowed. ${ssrf.privateAddressHint()}` };
  }
  const ca = normaliseCa(b.ca_cert);
  if (ca.error) return { error: ca.error };
  const bindDn = String(b.bind_dn || '').trim();
  if (!bindDn || bindDn.length > 1024) return { error: 'The bind DN (the service account) is required.' };
  const base = String(b.search_base || '').trim();
  if (!base || base.length > 1024) return { error: 'The user search base is required, for example OU=Staff,DC=acme,DC=com.' };
  const filter = String(b.search_filter || DEFAULTS.search_filter).trim();
  const fErr = filterTemplateError(filter);
  if (fErr) return { error: fErr };
  const emailAttr = String(b.email_attribute || DEFAULTS.email_attribute).trim();
  const nameAttr = String(b.name_attribute || DEFAULTS.name_attribute).trim();
  if (!ATTR_RE.test(emailAttr) || !ATTR_RE.test(nameAttr)) return { error: 'Attribute names are letters, digits and hyphens (for example mail, displayName).' };
  const groupDn = String(b.group_dn || '').trim();
  if (groupDn.length > 1024) return { error: 'The group DN is too long.' };
  const maxAttempts = intIn(b.max_attempts, 1, 20, DEFAULTS.max_attempts);
  const windowMinutes = intIn(b.window_minutes, 5, 1440, DEFAULTS.window_minutes);
  if (Number.isNaN(maxAttempts)) return { error: 'Failed attempts before lockout must be a whole number from 1 to 20.' };
  if (Number.isNaN(windowMinutes)) return { error: 'The lockout window must be a whole number of minutes from 5 to 1440.' };
  return {
    config: {
      url: u.url, starttls, ca_cert: ca.pem, bind_dn: bindDn, search_base: base, search_filter: filter,
      email_attribute: emailAttr, name_attribute: nameAttr, group_dn: groupDn,
      max_attempts: maxAttempts, window_minutes: windowMinutes,
    },
  };
}

/** The stored JSON, read defensively (a row from an older build may lack keys). */
function parseStoredConfig(json) {
  let c = {};
  try { c = JSON.parse(json || '{}') || {}; } catch { c = {}; }
  return { ...DEFAULTS, ...c };
}

/* ───────────── connecting ───────────── */

class LdapError extends Error {
  constructor(code, cause) { super(code); this.code = code; this.cause = cause; }
}

/** Resolve and vet the host. Returns every address it resolves to, all of them vetted. */
async function vetHost(host) {
  if (net.isIP(host)) {
    if (ssrf.isBlockedFor(host, host)) throw new LdapError('blocked_address');
    return [host];
  }
  let addrs;
  try { addrs = await dns.lookup(host, { all: true, verbatim: true }); } catch (e) { throw new LdapError('dns_failed', e); }
  if (!addrs || !addrs.length) throw new LdapError('dns_failed');
  for (const a of addrs) if (ssrf.isBlockedFor(a.address, host)) throw new LdapError('blocked_address');
  return addrs.map((a) => a.address);
}

/** What a connection error means, in our words. The upstream text is only ever logged. */
function classify(err) {
  if (err instanceof LdapError) return err.code;
  const code = String((err && err.code) || '');
  const msg = String((err && err.message) || '');
  if (err && err.name === 'InvalidCredentialsError') return 'invalid_credentials';
  // ldapts 9.3.11+ refuses to send on a client whose StartTLS session was lost (rather than reconnect
  // in clear). Same meaning as our own reconnect guard, and checked before the generic TLS match.
  if (/requires TLS because startTLS\(\) was called/i.test(msg)) return 'reconnect_refused';
  if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY|ALTNAME/i.test(code) || /certificate|tls|ssl/i.test(msg)) return 'tls_failed';
  if (/ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|EADDRNOTAVAIL|EAFNOSUPPORT|ECONNRESET|EPIPE/.test(code)) return 'connect_failed';
  if (/timeout|timed out|ETIMEDOUT/i.test(code + ' ' + msg)) return 'timeout';
  if (err && (err.name === 'SizeLimitExceededError')) return 'ambiguous';
  if (err && (err.name === 'NoSuchObjectError')) return 'no_such_object';
  return 'directory_error';
}

function tlsOptions(cfg, host) {
  const o = { minVersion: 'TLSv1.2', rejectUnauthorized: true };
  // SNI and the certificate name check use the NAME from the URL, never the pinned address.
  if (!net.isIP(host)) o.servername = host;
  else o.host = host;
  // An explicit CA replaces the public roots: trust exactly what the organization gave us.
  if (cfg.ca_cert) o.ca = cfg.ca_cert;
  return o;
}

/**
 * Open a client to the directory, TLS established, and hand it to `fn`. Always closed after,
 * including on timeout (the sockets are tracked and destroyed, since an unbind can hang too).
 */
async function withClient(cfg, fn, { pinned } = {}) {
  const u = parseDirectoryUrl(cfg.url, cfg.starttls);
  if (u.error) throw new LdapError('config_invalid');
  /*
   * Every vetted address in turn, as a browser would: a name that resolves to AAAA first but is
   * served only over IPv4 (or the reverse) must still work. Only when the connection itself failed
   * (refused, unreachable, connect timeout) before ANY socket was established, so nothing was sent
   * and no bind can have counted against anyone. Never an address that was not vetted.
   */
  const addresses = pinned ? [pinned] : (await vetHost(u.host)).slice(0, 4);
  let lastErr;
  for (const address of addresses) {
    const state = { reached: false };
    try {
      return await withClientAt(cfg, u, address, fn, state);
    } catch (e) {
      lastErr = e;
      const k = classify(e);
      if (state.reached || (k !== 'connect_failed' && k !== 'timeout')) throw e;
    }
  }
  throw lastErr;
}

async function withClientAt(cfg, u, address, fn, state) {
  const { Client } = require('ldapts');
  const sockets = new Set();
  let connects = 0;
  const track = (s) => {
    sockets.add(s);
    const reached = () => { state.reached = true; };
    s.once('connect', reached);
    s.once('secureConnect', reached);
    return s;
  };
  const tlsOpts = tlsOptions(cfg, u.host);
  const client = new Client({
    url: u.url,
    connectTimeout: CONNECT_TIMEOUT_MS,
    timeout: OPERATION_TIMEOUT_MS,
    // ldap://: a plain socket, to the vetted address. ⚠️ No tlsOptions here for StartTLS: ldapts
    // treats ANY tlsOptions on the client as "connect with implicit TLS", which an ldap:// server
    // does not speak. They go to startTLS() below instead.
    /*
     * ⚠️ ONE connection per client, ever. ldapts reconnects transparently when the server drops
     * the socket (any operation goes through _ensureConnected), and a reconnect on an ldap:// URL is
     * a PLAIN socket that StartTLS is never repeated on: the next bind or search would go out in
     * clear text. So a second connect throws instead, and the attempt fails as unavailable.
     */
    createConnection: (port) => {
      if (++connects > 1) throw new LdapError('reconnect_refused');
      return track(net.connect({ port, host: address }));
    },
    // ldaps:// is called as (port, host, options); a StartTLS upgrade as (options with a socket).
    createSecureConnection: (a, b, c) => {
      if (typeof a === 'object') return track(tls.connect({ ...a, ...tlsOpts, socket: a.socket }));
      if (++connects > 1) throw new LdapError('reconnect_refused');
      return track(tls.connect({ ...(c || {}), ...tlsOpts, port: a, host: address }));
    },
    ...(u.secure ? { tlsOptions: tlsOpts } : {}),
  });
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new LdapError('timeout')), DEADLINE_MS);
  });
  const work = (async () => {
    if (!u.secure) {
      // Before ANY bind. A server that refuses the upgrade fails the whole attempt: falling back to
      // clear text is exactly what an attacker in the middle would arrange.
      try { await client.startTLS({ ...tlsOpts }); } catch (e) {
        const k = classify(e);
        throw new LdapError(k === 'tls_failed' || k === 'timeout' || k === 'connect_failed' ? k : 'starttls_refused', e);
      }
    }
    return fn(client, address);
  })();
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
    work.catch(() => {});
    try { await Promise.race([client.unbind(), new Promise((r) => setTimeout(r, 500))]); } catch { /* closing */ }
    for (const s of sockets) { try { s.destroy(); } catch { /* closing */ } }
  }
}

const first = (v) => (Array.isArray(v) ? v[0] : v);

/** Codes that mean "we never got a working, encrypted connection". */
const CONNECT_FAILURES = new Set(['connect_failed', 'tls_failed', 'timeout', 'dns_failed', 'blocked_address', 'starttls_refused', 'reconnect_refused']);

/** A stable subject for the person: objectGUID (AD), entryUUID (OpenLDAP), else the DN. */
function subjectOf(entry) {
  const guid = first(entry.objectGUID);
  if (Buffer.isBuffer(guid) && guid.length) return `guid:${guid.toString('hex')}`;
  const uuid = first(entry.entryUUID);
  if (uuid && typeof uuid === 'string') return `uuid:${uuid.toLowerCase()}`;
  return `dn:${String(entry.dn).toLowerCase()}`;
}

/** DNs compared loosely: case, and spaces around separators, do not matter. */
const normDn = (dn) => String(dn || '').toLowerCase().replace(/\s*([,=+])\s*/g, '$1').trim();

async function inGroup(client, entry, groupDn) {
  const memberOf = [].concat(entry.memberOf || []).map(String).map(normDn);
  if (memberOf.includes(normDn(groupDn))) return true;
  const dn = escapeFilterValue(entry.dn);
  try {
    const { searchEntries } = await client.search(groupDn, {
      scope: 'base', filter: `(|(member=${dn})(uniqueMember=${dn}))`, attributes: ['dn'], sizeLimit: 1,
    });
    return searchEntries.length > 0;
  } catch (e) {
    if (classify(e) === 'no_such_object') return false;
    throw e;
  }
}

/** Find the single entry for an address, with the service account. */
async function findUser(client, cfg, email) {
  const { searchEntries } = await client.search(cfg.search_base, {
    scope: 'sub',
    filter: buildFilter(cfg.search_filter, email),
    attributes: ['dn', cfg.email_attribute, cfg.name_attribute, 'objectGUID', 'entryUUID', 'memberOf'],
    explicitBufferAttributes: ['objectGUID'],
    sizeLimit: 2,
    timeLimit: Math.ceil(OPERATION_TIMEOUT_MS / 1000),
    derefAliases: 'never',
  });
  return searchEntries;
}

/**
 * Check a password against the directory.
 *
 * `provider` is what lib/oidc-providers resolves for an ldap row: { ldapConfig, bindPassword }.
 * `beforeBind(dn)` is called once the entry is found and before the user bind, and returns true to
 * stop there (the route's per-account lockout, keyed on the DN so every spelling of one account
 * shares one counter).
 *
 * Resolves to { ok: true, claims, dn } or { ok: false, reason, dn? } where reason is one of
 *   'empty_password' | 'invalid'         the person's fault, or indistinguishable from it
 *   'not_found' | 'ambiguous' | 'not_in_group' | 'locked' | 'no_email'   reported to the client
 *                                        exactly like 'invalid', so nobody learns which
 *   'unavailable'                        the directory or our configuration (with `detail`)
 */
async function authenticate(provider, { email, password }, { beforeBind } = {}) {
  // ⚠️ FIRST, before a socket exists. See the header: AD answers an empty-password bind with success.
  if (typeof password !== 'string' || password.length === 0) return { ok: false, reason: 'empty_password' };
  if (password.length > MAX_PASSWORD_LENGTH || password.includes('\u0000')) return { ok: false, reason: 'invalid' };
  const addr = String(email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(addr)) return { ok: false, reason: 'invalid' };
  const cfg = provider.ldapConfig;
  if (!cfg || !provider.bindPassword) return { ok: false, reason: 'unavailable', detail: 'config_invalid' };

  let pinned = null;
  let entry;
  try {
    entry = await withClient(cfg, async (client, address) => {
      pinned = address;
      try { await client.bind(cfg.bind_dn, provider.bindPassword); } catch (e) { throw new LdapError(classify(e) === 'invalid_credentials' ? 'service_bind_failed' : classify(e), e); }
      let found;
      try { found = await findUser(client, cfg, addr); } catch (e) {
        if (classify(e) === 'ambiguous') return { reason: 'ambiguous' };
        if (CONNECT_FAILURES.has(classify(e))) throw e;
        throw new LdapError(classify(e) === 'no_such_object' ? 'search_base_missing' : 'search_failed', e);
      }
      if (found.length === 0) return { reason: 'not_found' };
      if (found.length > 1) return { reason: 'ambiguous' };
      const e = found[0];
      // Group admission BEFORE the user bind: someone outside the group never costs the account a
      // failed bind in the customer's directory.
      if (cfg.group_dn && !(await inGroup(client, e, cfg.group_dn))) return { reason: 'not_in_group', dn: e.dn };
      return { entry: e };
    });
  } catch (e) {
    return { ok: false, reason: 'unavailable', detail: classify(e), cause: e };
  }
  if (!entry.entry) {
    /*
     * No person to bind as, but answer in about the time a wrong password takes: a bind on a fresh
     * connection, as a DN that cannot exist, with a random password. Without it, "unknown" came back
     * one connection and one bind sooner than "wrong password", and the difference named the
     * accounts that exist. Nothing is locked by it: there is no such account to count against.
     */
    await withClient(cfg, (client) => client.bind(
      `cn=st-no-such-entry-${crypto.randomBytes(8).toString('hex')},${cfg.search_base}`,
      crypto.randomBytes(18).toString('base64'),
    ), { pinned }).catch(() => {});
    return { ok: false, reason: entry.reason, dn: entry.dn };
  }
  const found = entry.entry;
  if (beforeBind && beforeBind(found.dn)) return { ok: false, reason: 'locked', dn: found.dn };

  try {
    // A second connection, so the person's bind can never be confused with the service account's.
    await withClient(cfg, (client) => client.bind(found.dn, password), { pinned });
  } catch (e) {
    const k = classify(e);
    if (k === 'invalid_credentials') return { ok: false, reason: 'invalid', dn: found.dn, bindAttempted: true };
    // The bind may or may not have reached the directory: count it as if it did.
    return { ok: false, reason: 'unavailable', detail: k, cause: e, dn: found.dn, bindAttempted: true };
  }

  const mail = String(first(found[cfg.email_attribute]) || '').trim().toLowerCase();
  if (!mail) return { ok: false, reason: 'no_email', dn: found.dn };
  const name = String(first(found[cfg.name_attribute]) || '').trim().slice(0, 200);
  return { ok: true, dn: found.dn, claims: { sub: subjectOf(found), email: mail, name } };
}

/**
 * "Test connection" in Settings: connect, bind as the service account, read the search base, and
 * optionally look up one address (and its group membership). Never binds as a person, so it can
 * never count towards anyone's lockout. Each check is { name, ok, code, value? }; `code` is ours,
 * never the directory's text.
 */
async function testConnection(provider, sampleEmail) {
  const cfg = provider.ldapConfig;
  const checks = [];
  if (!provider.bindPassword) {
    checks.push({ name: 'ldap_bind', ok: false, code: 'no_bind_password' });
    return { ok: false, checks };
  }
  const connected = () => checks.push({ name: 'ldap_connect', ok: true, code: cfg.starttls ? 'starttls_ok' : 'ldaps_ok' });
  try {
    await withClient(cfg, async (client) => {
      // ldapts connects lazily, on the first operation: for ldaps:// the bind IS the connect, so
      // which check failed is read from the kind of error rather than assumed.
      try { await client.bind(cfg.bind_dn, provider.bindPassword); } catch (e) {
        const k = classify(e);
        if (CONNECT_FAILURES.has(k)) throw e;
        connected();
        checks.push({ name: 'ldap_bind', ok: false, code: k === 'invalid_credentials' ? 'service_bind_failed' : k });
        return;
      }
      connected();
      checks.push({ name: 'ldap_bind', ok: true, code: 'ok' });
      try {
        await client.search(cfg.search_base, { scope: 'base', filter: '(objectClass=*)', attributes: ['dn'], sizeLimit: 1 });
        checks.push({ name: 'ldap_search_base', ok: true, code: 'ok' });
      } catch (e) {
        checks.push({ name: 'ldap_search_base', ok: false, code: classify(e) === 'no_such_object' ? 'search_base_missing' : 'search_failed' });
        return;
      }
      const addr = String(sampleEmail || '').trim().toLowerCase();
      if (!addr) return;
      if (!EMAIL_RE.test(addr)) { checks.push({ name: 'ldap_sample_user', ok: false, code: 'bad_sample' }); return; }
      let found;
      try { found = await findUser(client, cfg, addr); } catch (e) {
        checks.push({ name: 'ldap_sample_user', ok: false, code: classify(e) === 'ambiguous' ? 'ambiguous' : 'search_failed' });
        return;
      }
      if (found.length !== 1) {
        checks.push({ name: 'ldap_sample_user', ok: false, code: found.length ? 'ambiguous' : 'not_found' });
        return;
      }
      const e = found[0];
      const mail = String(first(e[cfg.email_attribute]) || '');
      checks.push({ name: 'ldap_sample_user', ok: true, code: mail ? 'found' : 'no_email', value: String(e.dn).slice(0, 500) });
      if (cfg.group_dn) {
        const member = await inGroup(client, e, cfg.group_dn).catch(() => false);
        checks.push({ name: 'ldap_group', ok: member, code: member ? 'member' : 'not_member' });
      }
    });
  } catch (e) {
    const k = classify(e);
    if (!checks.length) checks.push({ name: 'ldap_connect', ok: false, code: k });
    else checks.push({ name: 'ldap_timeout', ok: false, code: k });
    console.warn(`[ldap] test connection for ${cfg.url} failed: ${k}: ${e && e.cause ? e.cause.message : e && e.message}`);
  }
  return { ok: checks.every((c) => c.ok), checks };
}

module.exports = {
  escapeFilterValue, escapeDnValue, buildFilter, filterTemplateError, parseDirectoryUrl, validateConfig,
  parseStoredConfig, normaliseCa, authenticate, testConnection, classify, DEFAULTS, MAX_PASSWORD_LENGTH,
  CONNECT_TIMEOUT_MS, OPERATION_TIMEOUT_MS, DEADLINE_MS,
  _withClient: withClient,   // tests only: the one-connection guard
};
