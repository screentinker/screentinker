'use strict';
/*
 * Should search engines index this instance at all?
 *
 * screentinker.com is the one public home of the marketing pages and guides. The same files ship in
 * every instance, so a first-party test server (alpha.screentinker.com) served a full, indexable copy
 * of the site: search results could show alpha's pages, and alpha's copy of a page competed with the
 * real one. The canonical tags already point at screentinker.com, but a canonical is a hint; noindex
 * is the instruction.
 *
 * ⚠️ DECIDED FROM SERVER CONFIG, NEVER FROM THE REQUEST. APP_URL and SEO_NOINDEX are set by whoever
 * runs the server. The Host and X-Forwarded-Host headers are chosen by the client, so a policy keyed
 * on them could be switched by anyone who can send a request.
 *
 * ⚠️ CUSTOMERS ARE NOT TOUCHED. A self-hosted server, a custom domain, a reverse proxy, localhost or
 * a private address keeps exactly the behaviour it had: indexable pages, no new header. Only an
 * APP_URL on a screentinker.com subdomain other than www (a first-party non-production server) is
 * noindexed by default. www is the production site's alias and already redirects to the canonical
 * host, so it never reaches the pages.
 *
 *   SEO_NOINDEX=1/true/yes   noindex every response on this instance (any server, any domain)
 *   SEO_NOINDEX=0/false/no   never noindex by this rule (overrides the subdomain default)
 *   unset                    the default above
 */

const MARKETING_HOST = 'screentinker.com';

function flag(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(s)) return true;
  if (['0', 'false', 'no', 'off'].includes(s)) return false;
  return null;
}

function hostOf(appUrl) {
  try { return new URL(String(appUrl || '').trim()).hostname.toLowerCase(); } catch (e) { return ''; }
}

/** { noindex, reason } for an instance with this APP_URL and SEO_NOINDEX. */
function policy({ appUrl, seoNoindex } = {}) {
  const forced = flag(seoNoindex);
  if (forced === true) return { noindex: true, reason: 'SEO_NOINDEX is set' };
  if (forced === false) return { noindex: false, reason: 'SEO_NOINDEX is off' };
  const host = hostOf(appUrl);
  if (host.endsWith('.' + MARKETING_HOST) && host !== 'www.' + MARKETING_HOST) {
    return { noindex: true, reason: `${host} is a first-party server that is not ${MARKETING_HOST}` };
  }
  return { noindex: false, reason: host ? `${host} keeps its pages indexable` : 'no APP_URL' };
}

module.exports = { policy, MARKETING_HOST };
