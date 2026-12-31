// Email sender with a pluggable transport: Microsoft Graph (default) or SMTP.
//
// Transport is chosen by EMAIL_TRANSPORT ("graph" | "smtp"; default "graph").
// An unknown value falls back to "graph" and is flagged by emailConfigStatus().
//
//   graph  — Microsoft Graph, client-credentials flow (no Graph SDK, plain HTTPS)
//     GRAPH_TENANT_ID, GRAPH_CLIENT_ID, GRAPH_CLIENT_SECRET,
//     GRAPH_SENDER_EMAIL, GRAPH_SENDER_NAME
//   smtp   — any standard mail server via nodemailer
//     SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASSWORD, SMTP_FROM
//
// When the selected transport is unconfigured, sendEmail() logs an [EMAIL] line
// to stdout and returns { sent:false, reason:'not_configured' } so local dev /
// test environments without mail access keep working.
//
// The heavy deps (@azure/msal-node for Graph, nodemailer for SMTP) are required
// lazily so a deploy that uses only one transport never needs the other, and the
// module loads cleanly when no email is configured at all.

const https = require('https');
const config = require('../config');

const VALID_TRANSPORTS = ['graph', 'smtp'];
const RAW_TRANSPORT = (config.emailTransport || 'graph').toLowerCase();
const TRANSPORT = VALID_TRANSPORTS.includes(RAW_TRANSPORT) ? RAW_TRANSPORT : 'graph';

let _msalClient = null;
let _cachedToken = null;      // { token: string, expiresAtMs: number }
let _smtpTransporter = null;

// ─────────────────────────── configuration ───────────────────────────

function graphMissing() {
  const missing = [];
  if (!config.graphTenantId) missing.push('GRAPH_TENANT_ID');
  if (!config.graphClientId) missing.push('GRAPH_CLIENT_ID');
  if (!config.graphClientSecret) missing.push('GRAPH_CLIENT_SECRET');
  if (!config.graphSenderEmail) missing.push('GRAPH_SENDER_EMAIL');
  return missing;
}

// SMTP needs a server (host+port) and a From identity. Auth is optional so an
// unauthenticated localhost relay works; but a user without a password is a
// misconfiguration, so flag it.
function smtpMissing() {
  const missing = [];
  if (!config.smtpHost) missing.push('SMTP_HOST');
  if (!config.smtpPort) missing.push('SMTP_PORT');
  if (!smtpFromAddress()) missing.push('SMTP_FROM (a full email address; or SMTP_USER, when that is one)');
  if (config.smtpUser && !config.smtpPassword) missing.push('SMTP_PASSWORD');
  return missing;
}

function isConfigured() {
  return (TRANSPORT === 'smtp' ? smtpMissing() : graphMissing()).length === 0;
}

// Startup diagnostics. Distinguishes three states so server.js can log the right
// thing: configured, intentionally-unconfigured (nothing set → silent stdout
// fallback), and partially-configured (some fields set but not all → real misconfig).
function emailConfigStatus() {
  const missing = TRANSPORT === 'smtp' ? smtpMissing() : graphMissing();
  const anySet = TRANSPORT === 'smtp'
    ? !!(config.smtpHost || config.smtpPort || config.smtpUser || config.smtpPassword || config.smtpFrom)
    : !!(config.graphTenantId || config.graphClientId || config.graphClientSecret || config.graphSenderEmail);
  return {
    transport: TRANSPORT,
    invalidTransport: !!config.emailTransport && !VALID_TRANSPORTS.includes(RAW_TRANSPORT),
    rawTransport: config.emailTransport || '',
    // Was a transport chosen at all (EMAIL_TRANSPORT set)? config.emailTransport defaults to graph.
    transportChosen: !!String(process.env.EMAIL_TRANSPORT || '').trim(),
    configured: missing.length === 0,
    partiallyConfigured: anySet && missing.length > 0,
    missing,
  };
}

// ─────────────────────────── Microsoft Graph ───────────────────────────

function getMsalClient() {
  if (_msalClient) return _msalClient;
  const msal = require('@azure/msal-node');
  _msalClient = new msal.ConfidentialClientApplication({
    auth: {
      clientId: config.graphClientId,
      authority: `https://login.microsoftonline.com/${config.graphTenantId}`,
      clientSecret: config.graphClientSecret,
    },
  });
  return _msalClient;
}

// Acquire a Graph access token via client credentials. Cached in memory until
// 60s before reported expiry; on cache miss or near-expiry, refresh.
async function getAccessToken() {
  if (_cachedToken && _cachedToken.expiresAtMs > Date.now() + 60_000) {
    return _cachedToken.token;
  }
  const client = getMsalClient();
  const result = await client.acquireTokenByClientCredential({
    scopes: ['https://graph.microsoft.com/.default'],
  });
  if (!result || !result.accessToken) throw new Error('No accessToken returned from MSAL');
  const expiresAtMs = result.expiresOn ? result.expiresOn.getTime() : (Date.now() + 3_300_000); // 55min fallback
  _cachedToken = { token: result.accessToken, expiresAtMs };
  return _cachedToken.token;
}

// POST /users/{sender}/sendMail. Plain HTTPS, no Graph SDK. Resolves on 2xx,
// rejects with status + body on anything else so the caller can log.
function postSendMail(token, payload) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = https.request({
      hostname: 'graph.microsoft.com',
      port: 443,
      path: `/v1.0/users/${encodeURIComponent(config.graphSenderEmail)}/sendMail`,
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
    }, res => {
      let chunks = '';
      res.on('data', c => { chunks += c; });
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) resolve();
        else reject(new Error(`Graph sendMail ${res.statusCode}: ${chunks.slice(0, 500)}`));
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

// The From address is always graphSenderEmail (so replies land in that mailbox);
// fromName overrides only the display name. subject/html are already finalized
// by sendEmail (prefix applied, html derived from text) — this builder is pure.
function buildGraphPayload(to, subject, html, fromName, cc, bcc) {
  const ccList = (Array.isArray(cc) ? cc : (cc ? [cc] : [])).filter(Boolean);
  const bccList = (Array.isArray(bcc) ? bcc : (bcc ? [bcc] : [])).filter(Boolean);
  return {
    message: {
      subject,
      body: { contentType: 'HTML', content: html },
      toRecipients: [{ emailAddress: { address: to } }],
      ...(ccList.length ? { ccRecipients: ccList.map((a) => ({ emailAddress: { address: a } })) } : {}),
      ...(bccList.length ? { bccRecipients: bccList.map((a) => ({ emailAddress: { address: a } })) } : {}),
      from: {
        emailAddress: {
          address: config.graphSenderEmail,
          name: fromName || config.graphSenderName || 'ScreenTinker',
        },
      },
    },
    saveToSentItems: false,
  };
}

// ─────────────────────────── SMTP (nodemailer) ───────────────────────────

const FULL_ADDRESS = /^[^\s@<>"(),;:]+@[^\s@<>"(),;:]+$|^[^\s@<>"(),;:]+@\[[^\s@<>\[\]]+\]$/;

/*
 * The sender as { name, address }, or null without one.
 *
 * nodemailer 11 refuses the whole message when the sender is not exactly an address, where 10 guessed.
 * A setting that has worked for years must not stop password resets, so what people really have in SMTP_FROM is
 * read here: the value in quotes (docker keeps the quotes of an env file), a name before or after the address
 * without < >, or only a name (then the address is SMTP_USER).
 */
function smtpSender() {
  let from = String(config.smtpFrom || '').trim();
  const quoted = /^(["'])(.*)\1$/.exec(from);
  if (quoted && !quoted[2].includes(quoted[1])) from = quoted[2].trim();
  const user = String(config.smtpUser || '').trim();
  let name = from, address = '';
  const angle = /^([^<>]*)<([^<>]*)>?[\s;,]*$/.exec(from);
  if (angle) [, name, address] = angle;
  else {
    const words = from.split(/\s+/);
    const at = words.filter((w) => w.includes('@'));
    if (at.length === 1) { address = at[0].replace(/^["']+|["';,]+$/g, ''); name = words.filter((w) => w !== at[0]).join(' '); }
  }
  address = address.trim();
  if (!FULL_ADDRESS.test(address)) {
    if (!FULL_ADDRESS.test(user)) return null;
    address = user;
  }
  name = name.trim().replace(/^(["'])(.*)\1$/, '$2').trim();
  return { name: name.includes('@') ? '' : name, address };
}

function smtpFromAddress() {
  const sender = smtpSender();
  return sender ? sender.address : '';
}

function getSmtpTransporter() {
  if (_smtpTransporter) return _smtpTransporter;
  const nodemailer = require('nodemailer');
  const opts = {
    host: config.smtpHost,
    port: Number(config.smtpPort),
    secure: !!config.smtpSecure,   // true = implicit TLS (465); false = STARTTLS (587)
  };
  if (config.smtpUser) opts.auth = { user: config.smtpUser, pass: config.smtpPassword };
  _smtpTransporter = nodemailer.createTransport(opts);
  return _smtpTransporter;
}

// Pure message builder (exported for tests). fromName overrides the display name
// while keeping the configured From address; otherwise SMTP_FROM is used, as smtpSender() reads it.
function buildSmtpMessage(to, subject, text, html, fromName, headers, cc, bcc) {
  const sender = smtpSender() || { name: '', address: '' };
  const name = fromName || sender.name;
  // "Name <address>" and a bare address go out as written.
  const asWritten = !fromName && (config.smtpFrom === sender.address || (/^[^"<>@]*<[^<>]+>$/.test(config.smtpFrom) && config.smtpFrom.endsWith(`<${sender.address}>`)));
  const from = asWritten ? config.smtpFrom : name ? { name, address: sender.address } : sender.address;
  const msg = { from, to, subject, html };
  const ccList = (Array.isArray(cc) ? cc : (cc ? [cc] : [])).filter(Boolean);
  const bccList = (Array.isArray(bcc) ? bcc : (bcc ? [bcc] : [])).filter(Boolean);
  if (ccList.length) msg.cc = ccList.join(', ');
  if (bccList.length) msg.bcc = bccList.join(', ');
  if (text) msg.text = text;   // keep a plain-text alternative when the caller gave one
  if (headers && Object.keys(headers).length) msg.headers = headers;
  return msg;
}

async function smtpSend(to, subject, text, html, fromName, headers, cc, bcc) {
  // SMTP is not HTTP, so the outbound ledger's diagnostics channels never see it: count it here
  // (host and port only — lib/outbound-ledger.js).
  require('../lib/outbound-ledger').note({ host: `${config.smtpHost}:${Number(config.smtpPort) || 25}`, protocol: 'smtp:', feature: 'email' });
  await getSmtpTransporter().sendMail(buildSmtpMessage(to, subject, text, html, fromName, headers, cc, bcc));
}

// ─────────────────────────── public surface ───────────────────────────

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c =>
    ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}

/*
 * Unsubscribe furniture for a bulk-ish email.
 *
 * ⚠️ OPT-IN PER CALL SITE, never automatic. Transactional mail — password reset, email verification,
 * a pairing code, a security notice — must not carry an unsubscribe link, because "stop sending me
 * these" applied to a password reset is an account someone can no longer recover. So a caller that
 * wants the footer passes `unsubscribeUserId`, and everything else is unaffected.
 *
 * ⚠️ THE HEADERS ONLY GO OUT OVER SMTP. Microsoft Graph's `internetMessageHeaders` rejects header
 * names that are not `X-`-prefixed, and `List-Unsubscribe` is not — attaching it to a Graph payload
 * fails the whole send, so an alert email would be silently lost in exchange for a nicety. Over Graph
 * the visible footer link is the unsubscribe path; over SMTP the mail client also gets its own
 * button. The link works identically either way, which is the part that matters.
 */
// What the footer calls the mail, per list (lib/unsubscribe-token.js PURPOSES).
const UNSUBSCRIBE_NOUN = { alerts: 'these alerts', freshness: 'this weekly digest' };

function unsubscribeParts(userId, list = 'alerts') {
  if (!userId) return { footerHtml: '', footerText: '', headers: null };
  const { unsubscribeUrl } = require('../lib/unsubscribe-token');
  const url = unsubscribeUrl(userId, list);
  // No APP_URL means no absolute origin to build a clickable link from. Emit nothing rather than a
  // link to `undefined/unsubscribe`.
  if (!url) return { footerHtml: '', footerText: '', headers: null };
  const noun = UNSUBSCRIBE_NOUN[list] || UNSUBSCRIBE_NOUN.alerts;
  return {
    footerHtml: `<hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0 12px">`
      + `<p style="font-family:sans-serif;font-size:12px;color:#64748b;margin:0">`
      + `Don't want ${noun}? <a href="${url}" style="color:#3b82f6">Unsubscribe</a>.`
      + ` Account email such as password resets will still reach you.</p>`,
    footerText: `\n\n---\nDon't want ${noun}? Unsubscribe: ${url}`,
    headers: {
      'List-Unsubscribe': `<${url}>`,
      // RFC 8058: tells the client it may POST rather than open a browser. Paired with the route's
      // refusal to act on GET, this is what makes a mail client's own button safe to wire up.
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}

// Caller passes { to, subject, text, html } (html optional; derived from text if
// absent). rawSubject:true sends the subject verbatim (no "[ScreenTinker] "
// prefix). fromName overrides the display name. Returns a result object and never
// throws — delivery failures are logged and returned as sent:false so app flow
// (offline alerts, signup mail, etc.) keeps running even when email is broken.
async function sendEmail({ to, subject, text, html, fromName, rawSubject, unsubscribeUserId, unsubscribeList, cc, bcc }) {
  if (!isConfigured()) {
    console.log(`[EMAIL] not configured - would send to ${to}: ${subject}`);
    if (text) console.log(`  ${text.split('\n')[0]}`);
    return { sent: false, reason: 'not_configured' };
  }
  // Dev allow-list (applies to every transport). Bypass sending for any recipient
  // not in the list. Skipped when graphDevRestrictTo is empty (i.e. prod).
  if (config.graphDevRestrictTo) {
    const allowed = config.graphDevRestrictTo
      .split(',')
      .map(s => s.trim().toLowerCase())
      .filter(Boolean);
    if (!allowed.includes(String(to).toLowerCase())) {
      console.log(`[EMAIL] dev restrict - would send to ${to}: ${subject} (suppressed)`);
      return { sent: false, reason: 'dev_restricted' };
    }
  }
  const finalSubject = rawSubject ? subject : `[ScreenTinker] ${subject}`;
  const unsub = unsubscribeParts(unsubscribeUserId, unsubscribeList || 'alerts');
  const baseHtml = html || `<pre style="font-family:sans-serif">${escapeHtml(text || '')}</pre>`;
  const finalHtml = baseHtml + unsub.footerHtml;
  const finalText = text ? text + unsub.footerText : text;
  try {
    if (TRANSPORT === 'smtp') {
      await smtpSend(to, finalSubject, finalText, finalHtml, fromName, unsub.headers, cc, bcc);
    } else {
      const token = await getAccessToken();
      await postSendMail(token, buildGraphPayload(to, finalSubject, finalHtml, fromName, cc, bcc));
    }
    console.log(`[EMAIL] sent to ${to}: ${subject}`);
    return { sent: true };
  } catch (e) {
    console.error(`[EMAIL] ${TRANSPORT} send failed for ${to}: ${e.message}`);
    return { sent: false, reason: `${TRANSPORT}_error`, error: e.message };
  }
}

module.exports = {
  sendEmail,
  // Exported so the footer/header rules are testable without a transport: which mail carries an
  // unsubscribe link is a correctness question, not a formatting one.
  unsubscribeParts,
  isConfigured,
  emailConfigStatus,
  // exported for tests
  buildSmtpMessage,
  buildGraphPayload,
  smtpFromAddress,
  smtpSender,
};
