'use strict';
/*
 * Where a new account came from: first touch and last touch, first-party only.
 *
 * The marketing pages keep two small records in the visitor's own browser (frontend/js/attribution.js):
 * the first time they arrived from outside, and the latest time. Each holds only the referring
 * site's HOSTNAME (never its path or query), the PATH of the page they landed on (never its query
 * string, which can carry tokens), and three UTM values. Nothing is sent anywhere until the person
 * creates an account; then the signup carries them and this module turns them into a source and a
 * channel on the funnel's `signup` event (lib/conversion-events.js, hosted only).
 *
 * ⚠️ HONEST BUCKETS:
 *   - No referrer and no UTM is `direct`, never guessed to be anything else. Many AI assistants and
 *     apps send no referrer, so AI traffic is UNDER-counted here, never over-counted.
 *   - A crawler does not sign up, and nothing is recorded until a signup, so crawler visits cannot
 *     appear as referrals.
 *   - An unknown referrer is recorded as its hostname under `referral`, not forced into a bucket.
 */

// hostname (without www.) or utm_source value -> [source, channel]. Checked by exact match, then by
// "ends with ." + key for subdomains. Keep keys lowercase.
const KNOWN = Object.freeze({
  // AI assistants and answer engines
  'chatgpt.com': ['chatgpt', 'ai'], 'chat.openai.com': ['chatgpt', 'ai'], 'openai.com': ['chatgpt', 'ai'], chatgpt: ['chatgpt', 'ai'],
  'claude.ai': ['claude', 'ai'], claude: ['claude', 'ai'],
  'perplexity.ai': ['perplexity', 'ai'], perplexity: ['perplexity', 'ai'],
  'gemini.google.com': ['gemini', 'ai'], 'bard.google.com': ['gemini', 'ai'], gemini: ['gemini', 'ai'],
  'copilot.microsoft.com': ['copilot', 'ai'], copilot: ['copilot', 'ai'],
  'you.com': ['you', 'ai'], 'phind.com': ['phind', 'ai'], 'kagi.com': ['kagi', 'search'],
  // search engines (gemini.google.com is matched above before google.*)
  google: ['google', 'search'], bing: ['bing', 'search'], 'bing.com': ['bing', 'search'],
  'duckduckgo.com': ['duckduckgo', 'search'], duckduckgo: ['duckduckgo', 'search'],
  'search.brave.com': ['brave', 'search'], 'ecosia.org': ['ecosia', 'search'], 'yandex.ru': ['yandex', 'search'], 'yandex.com': ['yandex', 'search'],
  'search.yahoo.com': ['yahoo', 'search'],
  // communities and code hosting
  'reddit.com': ['reddit', 'community'], 'old.reddit.com': ['reddit', 'community'], reddit: ['reddit', 'community'],
  'news.ycombinator.com': ['hackernews', 'community'], 'github.com': ['github', 'community'], github: ['github', 'community'],
  'discord.com': ['discord', 'community'], 'discord.gg': ['discord', 'community'],
  // software directories and reviews
  'capterra.com': ['capterra', 'review'], capterra: ['capterra', 'review'], 'g2.com': ['g2', 'review'], g2: ['g2', 'review'],
  'getapp.com': ['getapp', 'review'], 'softwareadvice.com': ['softwareadvice', 'review'],
  'alternativeto.net': ['alternativeto', 'review'], 'sourceforge.net': ['sourceforge', 'review'], 'producthunt.com': ['producthunt', 'review'],
  // social
  'youtube.com': ['youtube', 'social'], 'youtu.be': ['youtube', 'social'], youtube: ['youtube', 'social'],
  'linkedin.com': ['linkedin', 'social'], 'lnkd.in': ['linkedin', 'social'], linkedin: ['linkedin', 'social'],
  'x.com': ['x', 'social'], 't.co': ['x', 'social'], 'twitter.com': ['x', 'social'], 'facebook.com': ['facebook', 'social'],
  'bsky.app': ['bluesky', 'social'], 'mastodon.social': ['mastodon', 'social'],
});
const SEARCH_TLD = /^(www\.)?(google|bing|yahoo)\.[a-z.]{2,12}$/; // google.co.uk, bing.com, ...

const HOST = /^[a-z0-9.-]{1,64}$/;
const PATH = /^\/[A-Za-z0-9/._-]{0,63}$/;
const UTM = /^[a-z0-9._-]{1,48}$/;

function cleanHost(v) {
  if (typeof v !== 'string') return null;
  const h = v.trim().toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  return HOST.test(h) && h.includes('.') ? h : null;
}
function cleanUtm(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  return UTM.test(s) ? s : null;
}
function cleanPath(v) {
  if (typeof v !== 'string') return null;
  const p = v.split(/[?#]/)[0];
  return PATH.test(p) ? p : null;
}

/** A touch from the client, reduced to the fields we keep, or null. Anything malformed is dropped. */
function cleanTouch(t) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) return null;
  const out = {
    ref: cleanHost(t.ref), land: cleanPath(t.land),
    utm_source: cleanUtm(t.utm_source), utm_medium: cleanUtm(t.utm_medium), utm_campaign: cleanUtm(t.utm_campaign),
  };
  return Object.values(out).some(Boolean) ? out : null;
}

function lookup(key) {
  if (!key) return null;
  if (Object.prototype.hasOwnProperty.call(KNOWN, key)) return KNOWN[key];
  for (const k of Object.keys(KNOWN)) if (k.includes('.') && key.endsWith('.' + k)) return KNOWN[k];
  const m = SEARCH_TLD.exec(key);
  if (m) return KNOWN[m[2]];
  return null;
}

/**
 * { source, channel } for a cleaned touch. A UTM source wins over the referrer (a campaign link says
 * what it is); then the referrer; then `direct`. `ownHost` (APP_URL's host) is never a referrer.
 */
function classify(touch, { ownHost = 'screentinker.com' } = {}) {
  if (!touch) return { source: 'direct', channel: 'direct' };
  if (touch.utm_source) {
    const k = lookup(touch.utm_source.replace(/^www\./, ''));
    if (k) return { source: k[0], channel: k[1] };
    return { source: touch.utm_source, channel: 'campaign' };
  }
  const own = cleanHost(ownHost);
  if (touch.ref && touch.ref !== own && !(own && touch.ref.endsWith('.' + own))) {
    const k = lookup(touch.ref);
    if (k) return { source: k[0], channel: k[1] };
    return { source: touch.ref, channel: 'referral' };
  }
  return { source: 'direct', channel: 'direct' };
}

/**
 * The extra fields for the signup event's meta (conversion-events cleanMeta keeps 8 short keys:
 * method and src are already there, this adds at most 6).
 */
function signupMeta(attribution, opts) {
  if (!attribution || typeof attribution !== 'object') return {};
  const first = cleanTouch(attribution.first);
  const last = cleanTouch(attribution.last) || first;
  if (!first && !last) return {};
  const f = classify(first, opts);
  const l = classify(last, opts);
  const meta = { first_src: f.source, first_ch: f.channel, last_src: l.source, last_ch: l.channel };
  if (first && first.land) meta.first_land = first.land;
  if (first && first.utm_campaign) meta.first_camp = first.utm_campaign;
  return meta;
}

/*
 * Which journey a landing page belongs to, for the funnel (computed when reporting, from the
 * first_land path already on the signup event: nothing new is stored). Order matters: the first
 * match wins.
 */
const PATHS = [
  ['calculator', /^\/guides\/digital-signage-without-per-screen-fees(\.html)?$/],
  ['migration', /^\/(guides\/(switch-from-yodeck|reuse-yodeck-raspberry-pi)(\.html)?|compare\/.*)$/],
  ['enterprise', /^\/(solutions\/enterprise-digital-signage(\.html)?|pricing(\.html)?|guides\/digital-signage-users-roles(\.html)?)$/],
  ['deployment_choice', /^\/(guides\/(self-hosted-digital-signage|open-source-digital-signage)(\.html)?|cloud-digital-signage(\.html)?)$/],
];
function journeyOf(land) {
  if (typeof land !== 'string' || !land) return 'unknown';
  for (const [name, re] of PATHS) if (re.test(land)) return name;
  return 'other';
}

module.exports = { cleanTouch, classify, signupMeta, journeyOf, KNOWN };
