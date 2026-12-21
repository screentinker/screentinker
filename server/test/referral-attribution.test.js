'use strict';

/*
 * First-party signup attribution: what a touch may contain, how it is classified, and the funnel by
 * source. Direct traffic is never guessed to be AI, a malformed or hostile value is dropped, and a
 * query string never survives.
 */
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'st-attrib-'));
process.env.DATA_DIR = TMP;
delete process.env.SELF_HOSTED; // hosted: the only mode that records
process.env.NODE_ENV = 'test';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { db } = require('../db/database');
const conversion = require('../lib/conversion-events');
const { cleanTouch, classify, signupMeta } = require('../lib/referral-source');

test('a touch keeps only a hostname, a path and short tags', () => {
  assert.deepEqual(cleanTouch({ ref: 'WWW.Reddit.com', land: '/guides/x.html?token=secret#frag', utm_source: 'ChatGPT.com', utm_medium: 'referral', utm_campaign: 'q4', extra: 'dropped' }),
    { ref: 'reddit.com', land: '/guides/x.html', utm_source: 'chatgpt.com', utm_medium: 'referral', utm_campaign: 'q4' });
  assert.equal(cleanTouch({ ref: 'https://evil.test/path', land: 'javascript:alert(1)' }), null, 'a URL is not a hostname, and a non-path is not a path');
  assert.equal(cleanTouch({ utm_source: '<script>' }), null);
  assert.equal(cleanTouch({ utm_campaign: 'x'.repeat(49) }), null, 'over 48 characters is dropped');
  assert.equal(cleanTouch(null), null);
  assert.equal(cleanTouch(['a']), null);
  assert.equal(cleanTouch({ ref: 'localhost' }), null, 'a hostname needs a dot');
});

test('known sources: AI assistants, search engines, communities, reviews', () => {
  const c = (t) => classify(cleanTouch(t));
  assert.deepEqual(c({ ref: 'chatgpt.com' }), { source: 'chatgpt', channel: 'ai' });
  assert.deepEqual(c({ utm_source: 'chatgpt.com' }), { source: 'chatgpt', channel: 'ai' }, 'ChatGPT tags its links utm_source=chatgpt.com');
  assert.deepEqual(c({ ref: 'claude.ai' }), { source: 'claude', channel: 'ai' });
  assert.deepEqual(c({ ref: 'www.perplexity.ai' }), { source: 'perplexity', channel: 'ai' });
  assert.deepEqual(c({ ref: 'gemini.google.com' }), { source: 'gemini', channel: 'ai' }, 'Gemini before Google search');
  assert.deepEqual(c({ ref: 'copilot.microsoft.com' }), { source: 'copilot', channel: 'ai' });
  assert.deepEqual(c({ ref: 'google.co.uk' }), { source: 'google', channel: 'search' });
  assert.deepEqual(c({ ref: 'www.google.com' }), { source: 'google', channel: 'search' });
  assert.deepEqual(c({ ref: 'bing.com' }), { source: 'bing', channel: 'search' });
  assert.deepEqual(c({ ref: 'old.reddit.com' }), { source: 'reddit', channel: 'community' });
  assert.deepEqual(c({ ref: 'github.com' }), { source: 'github', channel: 'community' });
  assert.deepEqual(c({ ref: 'capterra.com' }), { source: 'capterra', channel: 'review' });
});

test('direct is direct, unknown sites are themselves, our own host is never a referrer', () => {
  assert.deepEqual(classify(null), { source: 'direct', channel: 'direct' });
  assert.deepEqual(classify(cleanTouch({ land: '/' })), { source: 'direct', channel: 'direct' }, 'no referrer and no tag is never guessed to be AI');
  assert.deepEqual(classify(cleanTouch({ ref: 'blog.example.org' })), { source: 'blog.example.org', channel: 'referral' });
  assert.deepEqual(classify(cleanTouch({ ref: 'alpha.screentinker.com' })), { source: 'direct', channel: 'direct' });
  assert.deepEqual(classify(cleanTouch({ ref: 'signage.example.com' }), { ownHost: 'signage.example.com' }), { source: 'direct', channel: 'direct' });
  assert.deepEqual(classify(cleanTouch({ utm_source: 'newsletter', utm_medium: 'email' })), { source: 'newsletter', channel: 'campaign' });
  assert.deepEqual(classify(cleanTouch({ ref: 'google.com', utm_source: 'reddit' })), { source: 'reddit', channel: 'community' }, 'a tag beats the referrer');
});

test('signup meta: first and last touch, landing page and campaign; last falls back to first', () => {
  assert.deepEqual(signupMeta({ first: { ref: 'chatgpt.com', land: '/guides/reuse-yodeck-raspberry-pi.html', utm_campaign: 'x' }, last: { ref: 'google.com' } }),
    { first_src: 'chatgpt', first_ch: 'ai', last_src: 'google', last_ch: 'search', first_land: '/guides/reuse-yodeck-raspberry-pi.html', first_camp: 'x' });
  assert.deepEqual(signupMeta({ first: { ref: 'reddit.com' } }), { first_src: 'reddit', first_ch: 'community', last_src: 'reddit', last_ch: 'community' });
  assert.deepEqual(signupMeta(undefined), {});
  assert.deepEqual(signupMeta('chatgpt'), {});
  assert.deepEqual(signupMeta({ first: { nonsense: 1 } }), {});
});

test('the signup event keeps the attribution within the meta limit', () => {
  const u = crypto.randomUUID();
  const meta = { method: 'password', src: 'hero', ...signupMeta({ first: { ref: 'claude.ai', land: '/compare/', utm_campaign: 'c' }, last: { utm_source: 'bing' } }) };
  assert.equal(conversion.record(db, { userId: u, event: 'signup', meta }), true);
  const stored = JSON.parse(db.prepare("SELECT meta FROM conversion_events WHERE user_id = ? AND event = 'signup'").get(u).meta);
  assert.equal(Object.keys(stored).length, 8);
  assert.equal(stored.first_src, 'claude');
  assert.equal(stored.last_src, 'bing');
});

test('the funnel by source counts signups, pairing, checkout and payment per source', () => {
  db.prepare('DELETE FROM conversion_events').run();
  const sign = (src, ch, extra = []) => {
    const u = crypto.randomUUID();
    conversion.record(db, { userId: u, event: 'signup', meta: { method: 'password', first_src: src, first_ch: ch, last_src: 'google', last_ch: 'search' } });
    for (const e of extra) conversion.record(db, { userId: u, event: e });
    return u;
  };
  sign('chatgpt', 'ai', ['first_pair', 'checkout_start', 'checkout_complete']);
  sign('chatgpt', 'ai', ['first_pair']);
  sign('reddit', 'community');
  const old = crypto.randomUUID();
  conversion.record(db, { userId: old, event: 'signup', meta: { method: 'sso' } });
  const first = conversion.bySource(db, { days: 30 }).rows;
  const row = (s) => first.find((r) => r.source === s);
  assert.deepEqual({ ...row('chatgpt') }, { source: 'chatgpt', channel: 'ai', signups: 2, paired: 2, checkout: 1, paid: 1 });
  assert.equal(row('reddit').signups, 1);
  assert.equal(row('unknown').signups, 1, 'no attribution is unknown, not direct');
  const last = conversion.bySource(db, { days: 30, touch: 'last' }).rows;
  assert.equal(last.find((r) => r.source === 'google').signups, 3);
});

test('the marketing script never sends anything and honours privacy signals', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'js', 'attribution.js'), 'utf8');
  assert.doesNotMatch(src, /fetch\(|XMLHttpRequest|sendBeacon|document\.cookie|new Image/, 'no network and no cookies');
  assert.match(src, /globalPrivacyControl/);
  assert.match(src, /doNotTrack/);
  assert.match(src, /location\.pathname/);
  assert.doesNotMatch(src, /location\.href/, 'the full URL is never read');
  assert.equal((src.match(/location\.search/g) || []).length, 1, 'the query string is read once...');
  assert.match(src, /new URLSearchParams\(location\.search\)/, '...only to pick out the UTM tags');
});

test('journeys come from the landing path already stored: calculator, migration, enterprise, deployment choice', () => {
  const { journeyOf } = require('../lib/referral-source');
  assert.equal(journeyOf('/guides/digital-signage-without-per-screen-fees.html'), 'calculator');
  assert.equal(journeyOf('/guides/switch-from-yodeck.html'), 'migration');
  assert.equal(journeyOf('/guides/reuse-yodeck-raspberry-pi.html'), 'migration');
  assert.equal(journeyOf('/compare/screentinker-vs-anthias-vs-xibo.html'), 'migration');
  assert.equal(journeyOf('/solutions/enterprise-digital-signage.html'), 'enterprise');
  assert.equal(journeyOf('/pricing'), 'enterprise');
  assert.equal(journeyOf('/guides/self-hosted-digital-signage.html'), 'deployment_choice');
  assert.equal(journeyOf('/cloud-digital-signage.html'), 'deployment_choice');
  assert.equal(journeyOf('/'), 'other');
  assert.equal(journeyOf(null), 'unknown');

  db.prepare('DELETE FROM conversion_events').run();
  const sign = (land, extra = []) => {
    const u = crypto.randomUUID();
    conversion.record(db, { userId: u, event: 'signup', meta: { method: 'password', ...(land ? { first_land: land } : {}) } });
    for (const e of extra) conversion.record(db, { userId: u, event: e });
  };
  sign('/guides/digital-signage-without-per-screen-fees.html', ['first_pair', 'checkout_start', 'checkout_complete']);
  sign('/guides/switch-from-yodeck.html', ['first_pair']);
  sign('/guides/switch-from-yodeck.html');
  sign(null);
  const rows = conversion.byJourney(db, { days: 30 });
  const j = (n) => rows.find((r) => r.journey === n);
  assert.deepEqual({ ...j('calculator') }, { journey: 'calculator', signups: 1, paired: 1, checkout: 1, paid: 1 });
  assert.deepEqual({ ...j('migration') }, { journey: 'migration', signups: 2, paired: 1, checkout: 0, paid: 0 });
  assert.equal(j('unknown').signups, 1, 'no landing page stays unknown');
});
