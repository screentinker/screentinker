'use strict';
/*
 * Site-wide SEO and commercial-consistency checks over every page in sitemap.xml (seo-meta.test.js
 * covers titles, descriptions, links and orphans; this covers the rest).
 *
 * Why: a third-party comparison page in December 2026 quoted the Pro plan as 15 screens for $99 while
 * screentinker.com said 22. Plan figures on our pages come from the plans table through tokens
 * (lib/plan-copy.js); a figure typed by hand is how the two drift. And a page that names the wrong
 * canonical, carries a stray noindex, or links a staging host is invisible until rankings move.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const FRONTEND = path.join(ROOT, 'frontend');
const ORIGIN = 'https://screentinker.com';

function fileFor(urlPath) {
  if (urlPath === '/') return path.join(FRONTEND, 'landing.html');
  if (urlPath.endsWith('/')) return path.join(FRONTEND, urlPath, 'index.html');
  const direct = path.join(FRONTEND, urlPath);
  if (!path.extname(urlPath) && fs.existsSync(`${direct}.html`)) return `${direct}.html`;
  return direct;
}
const locs = [...fs.readFileSync(path.join(FRONTEND, 'sitemap.xml'), 'utf8').matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map((m) => m[1]);
const pages = locs.map((loc) => ({ loc, u: loc.replace(/^https?:\/\/[^/]+/, ''), html: fs.readFileSync(fileFor(loc.replace(/^https?:\/\/[^/]+/, '')), 'utf8') }));
const head = (html) => html.slice(0, html.indexOf('</head>'));
const ldBlocks = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]);

// The pages this work added: held to the full checklist (older pages are held to what they already meet).
const NEW_PAGES = ['/compare/', '/compare/screentinker-vs-anthias-vs-xibo.html', '/guides/switch-from-yodeck.html',
  '/guides/reuse-yodeck-raspberry-pi.html', '/guides/digital-signage-without-per-screen-fees.html', '/guides/self-hosted-digital-signage.html'];

test('the sitemap lists only https://screentinker.com URLs, each once', () => {
  assert.ok(locs.length > 50);
  for (const l of locs) assert.ok(l.startsWith(ORIGIN + '/'), `${l} is not on ${ORIGIN}`);
  assert.equal(new Set(locs).size, locs.length, 'a URL is listed twice');
  for (const n of NEW_PAGES) assert.ok(locs.includes(ORIGIN + n), `${n} is not in the sitemap`);
});

test('every page: exactly one canonical, equal to its sitemap URL, and og:url agrees', () => {
  for (const { loc, u, html } of pages) {
    const canon = [...head(html).matchAll(/<link rel="canonical" href="([^"]+)"\s*\/?>/g)].map((m) => m[1]);
    assert.equal(canon.length, 1, `${u} has ${canon.length} canonical tags`);
    assert.equal(canon[0], loc, `${u}: canonical ${canon[0]} is not its sitemap URL`);
    const og = head(html).match(/<meta property="og:url" content="([^"]+)"\s*\/?>/);
    if (og) assert.equal(og[1], loc, `${u}: og:url ${og[1]} is not the canonical`);
  }
});

test('no page in the sitemap tells search engines to stay away', () => {
  for (const { u, html } of pages) {
    const robots = head(html).match(/<meta name="robots" content="([^"]+)"\s*\/?>/);
    if (robots) assert.doesNotMatch(robots[1], /noindex|none/, `${u} is in the sitemap but says ${robots[1]}`);
  }
});

test('every JSON-LD block parses, uses our canonical URLs, and claims no ratings or reviews', () => {
  for (const { loc, u, html } of pages) {
    for (const raw of ldBlocks(html)) {
      let data;
      assert.doesNotThrow(() => { data = JSON.parse(raw); }, `${u}: JSON-LD does not parse`);
      const text = JSON.stringify(data);
      assert.doesNotMatch(text, /"aggregateRating"|"@type":"Review"|"reviewRating"/, `${u}: ratings or reviews in structured data`);
      for (const m of text.matchAll(/"(?:url|item|@id|mainEntityOfPage)":"(https?:\/\/[^"]+)"/g)) {
        assert.ok(/^https:\/\/(screentinker\.com|github\.com|discord\.gg|www\.wikidata\.org|en\.wikipedia\.org)\b/.test(m[1]), `${u}: structured data points at ${m[1]}`);
      }
      if (data && /Article|TechArticle|WebPage|CollectionPage/.test(String(data['@type'])) && data.mainEntityOfPage) {
        const id = typeof data.mainEntityOfPage === 'string' ? data.mainEntityOfPage : data.mainEntityOfPage['@id'];
        assert.equal(id, loc, `${u}: mainEntityOfPage is not the canonical`);
      }
    }
  }
});

test('new pages: one H1, breadcrumbs, an article or collection, dated, and a visible FAQ that matches', () => {
  for (const n of NEW_PAGES) {
    const { html } = pages.find((p) => p.u === n);
    assert.equal((html.match(/<h1\b/g) || []).length, 1, `${n} must have one H1`);
    const blocks = ldBlocks(html).map((b) => JSON.parse(b));
    assert.ok(blocks.some((b) => b['@type'] === 'BreadcrumbList'), `${n} has no BreadcrumbList`);
    const art = blocks.find((b) => /Article|CollectionPage/.test(String(b['@type'])));
    assert.ok(art, `${n} has no Article/TechArticle/CollectionPage`);
    for (const d of ['datePublished', 'dateModified']) if (art[d]) assert.match(art[d], /^\d{4}-\d{2}-\d{2}/, `${n} ${d}`);
    const faq = blocks.find((b) => b['@type'] === 'FAQPage');
    if (faq) {
      const visible = [...html.matchAll(/<h3[^>]*>([\s\S]*?)<\/h3>/g)].map((m) => m[1].replace(/<[^>]+>/g, '').replace(/&rsquo;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').trim());
      for (const q of faq.mainEntity) assert.ok(visible.includes(q.name.replace(/’/g, "'")), `${n}: FAQ "${q.name}" is not a visible question`);
    }
    assert.match(html, /<link rel="stylesheet" href="\/css\/seo-page\.css">/, `${n} uses the shared page style`);
    assert.doesNotMatch(html, /<script[^>]+src="https?:\/\//, `${n} loads a third-party script`);
    assert.doesNotMatch(html, /fonts\.googleapis|cdn\.jsdelivr|unpkg\.com|cdnjs/, `${n} pulls from a CDN`);
    assert.doesNotMatch(html.replace(/<script[\s\S]*?<\/script>/g, ''), /[–—]/, `${n} contains an en or em dash`);
    for (const img of html.matchAll(/<img\b[^>]*>/g)) {
      assert.match(img[0], /\balt="[^"]*"/, `${n}: an image has no alt`);
      assert.match(img[0], /\bwidth="\d+"/, `${n}: an image has no width`);
      assert.match(img[0], /\bheight="\d+"/, `${n}: an image has no height`);
    }
  }
});

test('no staging or legacy marketing host leaks into a public page or llms.txt', () => {
  const texts = [...pages.map((p) => [p.u, p.html]), ['/llms.txt', fs.readFileSync(path.join(FRONTEND, 'llms.txt'), 'utf8')],
    ['/robots.txt', fs.readFileSync(path.join(FRONTEND, 'robots.txt'), 'utf8')]];
  for (const [u, s] of texts) {
    assert.doesNotMatch(s, /alpha\.screentinker\.com/, `${u} links the alpha test server`);
    assert.doesNotMatch(s, /wiredsignage\.com/i, `${u} names wiredsignage.com`);
    assert.doesNotMatch(s, /https?:\/\/www\.screentinker\.com/, `${u} links the www alias instead of the canonical host`);
  }
});

test('plan figures on marketing pages come from the plans table, never typed by hand', () => {
  /*
   * Our own plan prices and screen counts, typed as text, are what goes stale when a plan is edited
   * in the Platform admin. Pages write {{plan:...}} tokens instead (lib/plan-copy.js), which this reads
   * as written, so a token never matches. Competitor prices come from {{rival:...}} tokens and never
   * match either. The values checked are every plan's price and screen count in plan-copy's built-in
   * figures, plus 15 screens (Pro before it was raised to 22).
   */
  const { FALLBACK_PLANS } = require('../lib/plan-copy');
  const prices = new Set();
  const counts = new Set([15]);
  for (const p of Object.values(FALLBACK_PLANS)) {
    for (const v of [p.price_monthly, p.price_yearly]) if (v > 0) prices.add(String(v));
    if (p.max_devices > 1) counts.add(p.max_devices);
  }
  const esc = (v) => v.replace(/[.]/g, '\\.');
  const priceRe = new RegExp(`\\$(${[...prices].map(esc).join('|')})(?![\\d.,])`, 'g');
  // A screen count is a plan figure only next to a plan name ("Pro ... 22 screens"); "8 devices
  // certified" or a 22-screen example in a cost table is not.
  const plans = '(Free|Home|Starter|Pro|Business)';
  const n = `(${[...counts].join('|')}) (screens|devices|displays)`;
  const countRe = new RegExp(`\\b${plans}\\b[^.<{]{0,30}\\b${n}\\b|\\b${n}\\b[^.<{]{0,20}\\b${plans}\\b`, 'g');
  const bad = [];
  for (const { u, html } of pages) {
    const body = html.slice(html.indexOf('<body')).replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ');
    for (const re of [priceRe, countRe]) {
      for (const m of body.matchAll(re)) bad.push(`${u}: "${body.slice(Math.max(0, m.index - 40), m.index + m[0].length + 20).replace(/\s+/g, ' ').trim()}"`);
    }
  }
  assert.deepEqual(bad, [], `typed plan figures (use {{plan:...}} tokens):\n${bad.join('\n')}`);
});

test('llms.txt names the new pages and quotes no plan prices of its own', () => {
  const llms = fs.readFileSync(path.join(FRONTEND, 'llms.txt'), 'utf8');
  for (const n of NEW_PAGES) assert.ok(llms.includes(ORIGIN + n), `llms.txt does not list ${n}`);
  assert.doesNotMatch(llms, /\$\d/, 'llms.txt is static: a price typed there goes stale (point at /pricing instead)');
  assert.match(llms, /api\/subscription\/plans/);
});

test('trademarks: our pages carry the ScreenTinker™ line; pages naming Yodeck or OptiSigns mark them and carry the notice', () => {
  const company = ['legal/terms.html', 'legal/privacy.html', 'legal/third-party.html', 'api-docs.html', 'trust.html',
    'agency.html', 'delete-account.html', 'account-deleted.html', 'flash/index.html']
    .map((f) => ({ u: '/' + f, html: fs.readFileSync(path.join(FRONTEND, f), 'utf8') }));
  const missing = [];
  for (const { u, html } of [...pages, ...company]) {
    if (!/ScreenTinker(&trade;|™) is a trademark of Bytetinker LLC/.test(html)) missing.push(`${u}: no ScreenTinker™ line`);
    const body = html.slice(html.indexOf('<body'));
    for (const name of ['Yodeck', 'OptiSigns']) {
      if (!new RegExp(`\\b${name}\\b`).test(body.replace(/<[^>]+>/g, ' '))) continue;
      if (!body.includes(`${name}™`) && !body.includes(`${name}&trade;`)) missing.push(`${u}: ${name} is never marked ™`);
      if (!/class="tm-notice"[^>]*>[^<]*trademarks of their respective owners/.test(body)) missing.push(`${u}: names ${name} but has no trademark notice`);
    }
  }
  assert.deepEqual([...new Set(missing)], []);
});
