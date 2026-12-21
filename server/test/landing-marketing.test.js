'use strict';

/*
 * The marketing homepage (frontend/landing.html). This is the page that converts, about seven signups
 * a day, so the tests here are mostly about what must NOT change, and about the page not
 * contradicting itself or the server.
 *
 * The plan cards, the billing toggle and the sale prices moved to /pricing with the redesign, and
 * their tests moved with them to pricing-page.test.js. What stays here is what the homepage itself
 * still promises: the trial first, honest claims, a FAQ that matches its structured data, and links
 * that go somewhere.
 *
 * Plan figures on this page are {{plan:...}} tokens filled by the server (lib/plan-copy.js), so where
 * a test needs the numbers a visitor reads, it fills them the same way.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const planCopy = require('../lib/plan-copy');

const FRONTEND = path.join(__dirname, '..', '..', 'frontend');
const LANDING = fs.readFileSync(path.join(FRONTEND, 'landing.html'), 'utf8');

// Prod's rows, 2026-09-24, as the server reads them (id -> row).
const PLANS = Object.fromEntries([
  { name: 'free',       display_name: 'Free',     max_devices: 1,  max_storage_mb: 500,    price_monthly: 0,    price_yearly: 0,    active: 1 },
  { name: 'home',       display_name: 'Home',     max_devices: 2,  max_storage_mb: 2048,   price_monthly: 9.99, price_yearly: 99,   active: 1 },
  { name: 'starter',    display_name: 'Starter',  max_devices: 5,  max_storage_mb: 5120,   price_monthly: 39,   price_yearly: 389,  active: 1 },
  { name: 'pro',        display_name: 'Pro',      max_devices: 15, max_storage_mb: 20480,  price_monthly: 99,   price_yearly: 989,  active: 1 },
  { name: 'business',   display_name: 'Business', max_devices: 50, max_storage_mb: 102400, price_monthly: 199,  price_yearly: 1989, active: 1 },
  { name: 'enterprise', display_name: 'Custom',   max_devices: -1, max_storage_mb: -1,     price_monthly: 0,    price_yearly: 0,    active: 1 },
].map((p, i) => [p.name, { ...p, id: p.name, sort_order: i }]));
const FILLED = planCopy.fill(LANDING, PLANS);

const sectionFrom = (html, marker, end = '</section>') => {
  const at = html.indexOf(marker);
  assert.ok(at >= 0, `could not find ${marker} on the homepage`);
  return html.slice(at, html.indexOf(end, at));
};
const HERO = sectionFrom(FILLED, '<section class="hero">');

test('the things that convert are all still on the page', () => {
  // Every one of these was working before the redesign. A copy change must not quietly drop one.
  for (const [what, re] of [
    ['the free-trial line',          /14-day Pro trial: up to 15 screens, no credit card\./],
    ['the primary hero CTA',         /class="btn btn-primary" data-cta="home-hero">Start Free Today/],
    ['the GitHub CTA',               /View on GitHub/],
    ['the compare links',            /href="\/compare\/yodeck-alternative\.html"[^>]*>Yodeck(™)? alternative/],
    ['the certified-hardware link',  /href="\/certified-hardware"/],
    ['the live deployed counter',    /id="deployed-count"/],
    ['the enterprise contact form',  /id="contactModal"/],
    ['a route to the contact form',  /href="#enterprise-contact"/],
    ['the way to the prices',        /href="\/pricing"/],
  ]) {
    assert.match(FILLED, re, `${what} is missing from the homepage`);
  }
  // The contact form opens from /#enterprise-contact, which other pages and emails link to. A modal
  // nobody can open is a lead form that produces nothing.
  assert.match(LANDING, /window\.openContactModal = function/);
  assert.match(LANDING, /location\.hash === '#enterprise-contact'/);
  assert.match(LANDING, /fetch\('\/api\/contact\/enterprise'/);
});

test('every trial length on the page is the one the server grants', () => {
  // The trial is the primary call to action, so the number in it must be the real one. It comes from
  // lib/trial-days.js (what middleware/subscription.js grants), not from whoever last edited the copy.
  const days = require('../lib/trial-days').TRIAL_DAYS;
  const claims = [...LANDING.matchAll(/(\d+)-day|(\d+) days of/g)].map((m) => Number(m[1] || m[2]));
  assert.ok(claims.length >= 3, 'the page states the trial length');
  for (const n of claims) assert.equal(n, days, `the page says ${n} days, the server grants ${days}`);
  assert.match(HERO, new RegExp(`${days}-day Pro trial`), 'the line under the hero buttons');
});

test('the trial line quotes the Pro plan\'s real screen count, filled by the server', () => {
  // "up to 15 screens" was typed by hand once, and a plan edit in the admin left it wrong. It is a
  // token now, and must stay one, or the hero promises a number checkout does not honour.
  assert.match(LANDING, /trial: up to \{\{plan:pro\.screens\}\} screens/);
  const edited = { ...PLANS, pro: { ...PLANS.pro, max_devices: 22 } };
  assert.match(planCopy.fill(LANDING, edited), /trial: up to 22 screens/);
});

test('the hero leads with the trial, and self-hosting is the smaller second route', () => {
  const btns = HERO.slice(HERO.indexOf('class="hero-btns"'), HERO.indexOf('class="trial-line"'));
  const buttons = btns.match(/<a [^>]*class="btn [^"]*"[^>]*>[^<]*</g) || [];
  assert.equal(buttons.length, 2, 'two hero buttons');
  assert.match(buttons[0], /class="btn btn-primary"[^>]*>Start Free Today/, 'the first button is the trial');
  // The open-source route is there, but as the outline button, not a second primary.
  assert.match(buttons[1], /class="btn btn-outline"[^>]*>View on GitHub/);
  // The trial terms sit right under the buttons, before the self-host line.
  assert.ok(HERO.indexOf('class="trial-line"') < HERO.indexOf('Self-host free'));
  assert.match(HERO, /Open source \(MIT\) · Self-host free · Or use our cloud/);
});

test('the live deployed count sits in the hero, hidden until a real number arrives, and is shown once', () => {
  /*
   * ⚠️ Only the deployment that collects install statistics answers /api/public/stats. Everywhere
   * else it 404s, and on a new instance the count is 0, so the line starts hidden and stays hidden.
   * A marketing page must not show an empty frame or a zero.
   */
  assert.match(HERO, /<div class="trust" id="deployed-stat" hidden>/);
  assert.match(HERO, /id="deployed-count"/);
  // It must sit AFTER the trial CTA: social proof backs the ask, it doesn't replace it.
  assert.ok(HERO.indexOf('id="deployed-stat"') > HERO.indexOf('Start Free Today'));
  // Rendered once.
  assert.equal((LANDING.match(/id="deployed-count"/g) || []).length, 1);
  // The fetch only reveals it for a real, positive number.
  const fetchBlock = LANDING.slice(LANDING.indexOf("fetch('/api/public/stats')")).slice(0, 600);
  assert.match(fetchBlock, /!\(st\.screens > 0\)\) return/);
  assert.match(fetchBlock, /getElementById\('deployed-stat'\)\.hidden = false/);
});

test('the sale banner runs on the server clock and sends visitors to the prices', () => {
  // The homepage shows a running sale but no cards, so the banner's job is to get the visitor to
  // /pricing, where the struck-through prices are. The countdown uses the server's clock so a wrong
  // system clock does not show a sale that has ended.
  assert.match(LANDING, /<a class="sale-bar" id="saleBar" href="\/pricing" hidden>/);
  assert.match(LANDING, /fetch\('\/api\/subscription\/promotion'\)/);
  assert.match(LANDING, /promo\.server_now \* 1000 - Date\.now\(\)/, 'skew-corrected against the server clock');
  assert.match(LANDING, /if \(left === 0\) \{ clearInterval\(timer\); bar\.hidden = true;/, 'the banner goes at zero');
});

test('the honest-claims lines stay: alerts are a display channel, and nothing we cannot support', () => {
  const visible = LANDING.replace(/<!--[\s\S]*?-->/g, '');
  assert.match(visible, /a display channel for alerts, not a certified life-safety system/);
  // Audience counting left the homepage with the capability groups. If it comes back, its privacy
  // model comes with it: a camera feature described without one reads as surveillance.
  if (/audience counting/i.test(visible)) {
    for (const phrase of [/no image is stored or sent/, /nobody is identified/, /Off until an admin turns it on/]) {
      assert.match(visible, phrase);
    }
  }
  // Claims we cannot support must not appear in visible copy.
  for (const word of [/SOC ?2/, /HIPAA/, /GDPR[- ]compliant/i, /ISO ?27001/, /99\.\d+% uptime/i, /seamless/i, /revolutionary/i, /game-changing/i]) {
    assert.doesNotMatch(visible, word);
  }
});

test('a beta platform is labelled beta where the homepage lists it', () => {
  // The Mac/iPad player is still beta (its own guide says so). Listing it beside the finished
  // players with no qualifier tells a buyer it is as ready as they are, and they find out otherwise
  // on their own screens. The old platform tile carried "Beta" as its caption.
  const guide = fs.readFileSync(path.join(FRONTEND, 'guides', 'mac-ipad-digital-signage.html'), 'utf8');
  if (!/\bbeta\b/i.test(guide)) return; // promoted out of beta: nothing to label
  const chip = (LANDING.match(/<a href="\/guides\/mac-ipad-digital-signage\.html">[^<]*<\/a>/) || [])[0];
  assert.ok(chip, 'the homepage lists the Mac/iPad player');
  assert.match(chip, /beta/i, `the Mac/iPad listing does not say beta: ${chip}`);
});

test('the visible FAQ and the FAQPage JSON-LD ask the same questions', () => {
  const faq = sectionFrom(LANDING, 'id="faq"');
  const visible = [...faq.matchAll(/<summary>([\s\S]*?)<\/summary>/g)]
    .map((m) => m[1].replace(/&rsquo;/g, "'").replace(/&amp;/g, '&'));
  assert.ok(visible.length >= 4, 'the FAQ has its questions');
  const ld = JSON.parse(LANDING.match(/<script type="application\/ld\+json">\s*(\{\s*"@context": "https:\/\/schema.org",\s*"@type": "FAQPage"[\s\S]*?)<\/script>/)[1]);
  assert.deepEqual(ld.mainEntity.map((q) => q.name.replace(/’/g, "'")), visible);
});

test('the structured data still describes the organisation, the site and the software', () => {
  // Search engines read these for the knowledge panel and the sitelinks search box; losing one in a
  // redesign is invisible on the page and costly in results.
  const graph = JSON.parse(FILLED.match(/<script type="application\/ld\+json">\s*(\{\s*"@context": "https:\/\/schema.org",\s*"@graph"[\s\S]*?)<\/script>/)[1])['@graph'];
  assert.deepEqual(graph.map((n) => n['@type']).sort(), ['Organization', 'SoftwareApplication', 'WebSite']);
  // Prices in it are tokens, filled from the plans table, so the JSON-LD cannot quote a stale price.
  const pro = graph.find((n) => n['@type'] === 'SoftwareApplication').offers.find((o) => o.name === 'Pro');
  assert.equal(pro.price, '99');
});

test('every platform and comparison link on the homepage points to a page that exists', () => {
  const links = [...LANDING.matchAll(/href="(\/(?:guides|compare|solutions|integrations)\/[^"#]*)"/g)].map((m) => m[1]);
  assert.ok(links.filter((h) => h.startsWith('/compare/')).length >= 6, 'the switching row links the comparisons');
  for (const href of new Set(links)) {
    const file = path.join(FRONTEND, href.endsWith('/') ? href + 'index.html' : href);
    assert.ok(fs.existsSync(file), `the homepage links ${href}, which does not exist`);
  }
  // And every comparison page we publish is in the switching row: one left out gets no internal link.
  for (const f of fs.readdirSync(path.join(FRONTEND, 'compare')).filter((n) => n.endsWith('-alternative.html'))) {
    assert.ok(links.includes(`/compare/${f}`), `the homepage does not link /compare/${f}`);
  }
  // The two routes that are not files are served by the server, not the static mount.
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(LANDING, /href="\/templates"/);
  assert.match(server, /app\.get\('\/templates', /);
  assert.match(server, /app\.use\('\/certified-hardware', /);
});
