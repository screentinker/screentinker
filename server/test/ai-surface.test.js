'use strict';

/*
 * The machine-readable front door: discovery documents, content negotiation, and the Markdown
 * rendition of our own pages.
 *
 * ⚠️ THE RULE THIS FILE ENFORCES IS "ADVERTISE ONLY WHAT WE SERVE". A discovery document is a promise
 * an agent acts on — it fetches the URL, attempts the flow, calls the endpoint. Advertising a
 * capability this deployment does not have produces agents that fail in a way they cannot diagnose,
 * which is worse for us than not appearing capable at all.
 *
 * The second rule is that a BROWSER MUST NEVER GET MARKDOWN. Browsers send `*​/*;q=0.8`, which matches
 * text/markdown; honouring a wildcard would serve plain text to every human visitor on the site.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ai = require('../lib/ai-surface');
const md = require('../lib/markdown-rendition');

const FRONTEND = path.join(__dirname, '..', '..', 'frontend');
const BASE = 'https://screentinker.com';

// ───────────────────────────── agent skills & capability catalogue ─────────────────────────────

const skills = require('../lib/agent-skills');

test('⚠️ every published skill digest describes the bytes we actually serve', () => {
  /*
   * An agent may verify the digest before trusting the artifact, so a digest maintained separately
   * from the prose is wrong the first time anybody edits a sentence — and a mismatch reads as
   * TAMPERING, not as staleness, which is a far worse thing to be accused of. Both come from one
   * function over one string.
   */
  const crypto = require('node:crypto');
  const idx = skills.skillsIndex(BASE);
  assert.ok(idx.skills.length > 0);
  assert.equal(idx.$schema, 'https://schemas.agentskills.io/discovery/0.2.0/schema.json');
  for (const entry of idx.skills) {
    assert.match(entry.name, /^[a-z0-9-]+$/, 'skill names are lowercase alphanumeric and hyphens');
    assert.equal(entry.type, 'skill-md');
    assert.ok(entry.description && entry.description.length > 20);
    assert.equal(entry.url, `${BASE}/.well-known/agent-skills/${entry.name}/SKILL.md`);
    const served = skills.skillMarkdown(skills.byName(entry.name), BASE);
    const real = `sha256:${crypto.createHash('sha256').update(served, 'utf8').digest('hex')}`;
    assert.equal(entry.digest, real, `${entry.name}: the index digest does not describe the artifact`);
  }
});

test('⚠️ a skill does not instruct an agent to do something this product cannot do', () => {
  /*
   * A skill is read by something that will then go and act. A plausible instruction that does not
   * match the API is worse than no skill at all: the agent follows it, fails, and has no way to tell
   * that the DOCUMENT was wrong rather than its own request. So the tool names a skill mentions must
   * be tools we actually publish.
   */
  const tools = require('../lib/mcp/tools');
  // ⚠️ Tool names AND command values. A skill legitimately names both — `send_command` is a tool,
  // `screen_on` is one of the commands you pass to it — and the first version of this test failed on
  // that, which would have pushed the prose into being LESS accurate to satisfy the check. Both
  // vocabularies are verified, which is what we actually want.
  const { ALLOWED_COMMANDS } = require('../lib/device-command');
  const known = new Set([...tools.TOOLS.map((t) => t.name), ...ALLOWED_COMMANDS]);
  for (const s of skills.SKILLS) {
    const body = skills.skillMarkdown(s, BASE);
    const mentioned = [...body.matchAll(/`([a-z_]{4,})`/g)].map((m) => m[1])
      .filter((w) => w.includes('_') && !['text_markdown', 'st_install_id'].includes(w));
    for (const m of mentioned) {
      assert.ok(known.has(m), `${s.name} names \`${m}\`, which is not a tool we publish`);
    }
    // And it must not promise the one thing we deliberately do not offer.
    assert.ok(!/register(ation)? endpoint(?!.{0,40}(no|not|cannot))/i.test(body)
      || /no registration endpoint|cannot obtain a token/i.test(body),
      `${s.name} must not imply an agent can register itself`);
  }
});

test('⚠️ the capability catalogue lists only things we serve', () => {
  // A catalogue is read by something that will then GO THERE. An entry for a capability we do not
  // have costs an agent a request and its trust, and we would never hear about it.
  const cat = ai.aiCatalog(BASE);
  assert.ok(typeof cat.specVersion === 'string' && cat.specVersion.length);
  assert.ok(cat.host && cat.host.displayName && cat.host.identifier);
  assert.ok(Array.isArray(cat.entries) && cat.entries.length);
  for (const e of cat.entries) {
    assert.ok(e.identifier && e.displayName && e.type, 'identifier, displayName and type are required');
    const has = ('url' in e ? 1 : 0) + ('data' in e ? 1 : 0);
    assert.equal(has, 1, `${e.identifier}: exactly one of url or data`);
    assert.match(e.type, /^[a-z]+\/[a-z0-9.+-]+$/, `${e.type} is not a media type`);
    if (e.url) assert.ok(e.url.startsWith(BASE), `${e.url} is not served by this instance`);
  }
  // ⚠️ CORS is part of the spec here: browser-side agents read this, and without the header the
  // document exists and is unreadable by half the clients it is published for.
  assert.match(SERVER_SRC, /ai-catalog\.json[\s\S]{0,240}Access-Control-Allow-Origin/);
  // robots.txt points at it, which is the other way the scanner and a crawler find it.
  const robots = fs.readFileSync(path.join(FRONTEND, 'robots.txt'), 'utf8');
  assert.match(robots, /^Agentmap: https:\/\/screentinker\.com\/\.well-known\/ai-catalog\.json$/m);
});

// ───────────────────────────── protected resource metadata ─────────────────────────────

test('⚠️ the resource metadata advertises only scopes a token can actually be minted with', () => {
  /*
   * RFC 9728. A document that offers a scope the minting code rejects is worse than one that says
   * nothing: a client asks for it and is refused with no way to tell that the ADVERTISEMENT was
   * wrong rather than its request. Both sides read lib/api-scopes.js, and this asserts the route
   * that mints tokens still does.
   */
  const { SCOPES } = require('../lib/api-scopes');
  const doc = ai.protectedResourceMetadata(BASE);
  assert.deepEqual(doc.scopes_supported, [...SCOPES]);
  const tokensSrc = fs.readFileSync(path.join(__dirname, '..', 'routes', 'tokens.js'), 'utf8');
  assert.match(tokensSrc, /require\('\.\.\/lib\/api-scopes'\)/,
    'tokens.js must mint against the same list the metadata publishes');
  assert.ok(!/const SCOPES = \[/.test(tokensSrc), 'tokens.js must not keep a second copy');
});

test('⚠️ the resource metadata claims no authorization server, because there is none', () => {
  /*
   * `authorization_servers` is OPTIONAL in RFC 9728 and this resource delegates to nothing: no
   * /authorize, no /token, and sessions are signed with a symmetric secret so there is no key a
   * jwks_uri could serve. Naming an issuer would send a client into a redirect dance ending at a
   * 404 — the wasted-retries failure the auth guide exists to prevent. Everything true is published.
   */
  const doc = ai.protectedResourceMetadata(BASE);
  assert.ok(!('authorization_servers' in doc), 'do not name an authorization server we do not have');
  assert.ok(!('jwks_uri' in doc), 'there is no public key to publish; sessions are HMAC-signed');
  assert.equal(doc.resource, BASE);
  assert.deepEqual(doc.bearer_methods_supported, ['header']);
  assert.equal(doc.resource_documentation, `${BASE}/auth.md`,
    'a reader that finds no authorization server must be sent to the prose');
});

test('⚠️ a 401 says where to read about the resource', () => {
  // RFC 9728 §5.1. Without it, an agent that arrives with no credential can only probe blindly,
  // which is exactly what the auth guide is written to stop. One builder, so the API and the MCP
  // endpoint cannot disagree about the pointer.
  const authSrc = fs.readFileSync(path.join(__dirname, '..', 'middleware', 'auth.js'), 'utf8');
  assert.match(authSrc, /function wwwAuthenticate\(req\)/);
  assert.match(authSrc, /resource_metadata="\$\{base\}\/\.well-known\/oauth-protected-resource"/);
  assert.match(authSrc, /module\.exports = \{ wwwAuthenticate,/);
  const mcpSrc = fs.readFileSync(path.join(__dirname, '..', 'routes', 'mcp.js'), 'utf8');
  assert.match(mcpSrc, /wwwAuthenticate\(req\)/, 'the MCP 401 must use the shared builder');
  assert.ok(!/realm="ScreenTinker", error="invalid_token"'/.test(mcpSrc),
    'the MCP route must not hand-roll its own header');
});

// ───────────────────────────── auth.md discovery ─────────────────────────────

const SERVER_SRC = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');

test('⚠️ auth.md is served from the service ROOT, not only from /.well-known', () => {
  /*
   * The convention puts this document at /auth.md. We published only the well-known copy, so a
   * scanner asking for /auth.md got the SPA shell — 200, text/html, 21 KB — and recorded the
   * instance as not supporting the standard at all. A soft-404 is indistinguishable from a wrong
   * answer to anything that is not a browser.
   */
  assert.match(SERVER_SRC, /app\.get\('\/auth\.md', serveAuthMarkdown\)/);
  assert.match(SERVER_SRC, /app\.get\('\/\.well-known\/auth\.md', serveAuthMarkdown\)/);
  // One handler, so the two copies cannot drift into disagreeing about how to authenticate.
  assert.equal((SERVER_SRC.match(/const serveAuthMarkdown =/g) || []).length, 1);
});

test('⚠️ the auth.md H1 names the document, because that is what identifies it', () => {
  // Scanners key on the heading as well as the path. "Authenticating with the ScreenTinker API"
  // reads as a page that happens to be about auth, not as the document the convention defines.
  const h1 = ai.authMarkdown(BASE).split('\n')[0];
  assert.match(h1, /^# /);
  assert.match(h1, /auth\.md/i, 'the H1 must contain "auth.md"');
});

test('⚠️ with no OAuth, auth.md has to be self-contained', () => {
  /*
   * This instance has no authorization server, so there is no protected-resource metadata to point
   * at and inventing some would be worse than silence. Everything an agent needs is therefore in
   * this one document: who it is for, how to get a credential, the one supported method, and what
   * to do when it has none.
   */
  const doc = ai.authMarkdown(BASE);
  assert.match(doc, /\*\*Audience:\*\*/, 'it must say who it is for');
  assert.match(doc, /## Registration/);
  assert.match(doc, /no programmatic registration endpoint/i);
  assert.match(doc, /bearer/i, 'it must name the supported method');
  assert.match(doc, new RegExp(`${BASE}/app#/settings`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    'it must name the human provisioning surface');
  assert.match(doc, /Authorization: Bearer st_/, 'it must show how the credential is used');
  // ⚠️ And it must NOT claim an OAuth capability this deployment does not have.
  assert.ok(!/oauth-protected-resource|authorization_servers/.test(doc),
    'do not advertise OAuth metadata that is not published');
});

test('⚠️ an unknown /.well-known path 404s instead of returning the app shell', () => {
  /*
   * Everything under /.well-known is machine-read and the SPA catch-all answers any unmatched path
   * with index.html and a 200 — so /.well-known/oauth-protected-resource replied with 21 KB of HTML
   * and a success code. "We do not do OAuth" is a useful answer that only a 404 conveys.
   */
  assert.match(SERVER_SRC, /app\.all\('\/\.well-known\/\{\*rest\}'/);
  const guard = SERVER_SRC.indexOf("app.all('/.well-known/{*rest}'");
  // After the real routes, or it would swallow them.
  assert.ok(SERVER_SRC.indexOf("app.get('/.well-known/api-catalog'") < guard);
  assert.ok(SERVER_SRC.indexOf("app.get('/.well-known/auth.md', serveAuthMarkdown)") < guard);
  // Before the SPA catch-all, or the shell answers first and the guard never runs.
  assert.ok(guard < SERVER_SRC.lastIndexOf("app.get('/{*splat}'"));
  /*
   * ⚠️ AND AFTER express.static. Above it, this would have swallowed
   * /.well-known/acme-challenge/... — certbot's webroot proof of domain control — so a self-hoster's
   * TLS renewal would fail silently and the certificate would expire sixty days later, nowhere near
   * this code. Anything real has already answered by the time the guard runs.
   */
  assert.ok(SERVER_SRC.indexOf('express.static(config.frontendDir') < guard,
    'the /.well-known guard must sit below express.static or it breaks ACME renewal');

  /*
   * ⚠️ AND THE 404 MUST DESCRIBE ITSELF FROM THE ROUTES, NOT FROM A TYPED LIST. The first version
   * named auth.md and api-catalog by hand and was wrong the same day, once the protected-resource
   * metadata and the MCP server card were added. A 404 that misdescribes what the server publishes
   * is worse than a bare one: it is what a client reads when it is already lost.
   */
  const body = SERVER_SRC.slice(guard, SERVER_SRC.indexOf('app.get(', guard));
  // ⚠️ Strip comments before asserting ABSENCE — the comment here explains why the list is derived
  // and names the documents it used to hand-list, so the raw text always "contains" them. Third
  // suite this has caught out.
  const code = body.split('\n').filter((l) => !/^\s*(\*|\/\*|\/\/)/.test(l)).join('\n');
  assert.match(code, /app\.router\.stack/, 'the published list must be derived from the routes');
  assert.ok(!/auth\.md and/.test(code), 'do not hand-list the published documents');
  assert.match(code, /!path\.endsWith\('\{\*rest\}'\)/, 'the guard route must not list itself');
});

test('the discovery documents point at the root copy we actually serve', () => {
  const cat = ai.apiCatalog(BASE).linkset[0];
  assert.equal(cat['service-meta'][0].href, `${BASE}/auth.md`);
  assert.match(ai.linkHeader(BASE), /<https:\/\/screentinker\.com\/auth\.md>; rel="service-meta"/);
});

// ───────────────────────────── which pages have a rendition ─────────────────────────────

test('published pages resolve, including directory indexes', () => {
  assert.ok(ai.markdownSource(FRONTEND, '/guides/brightsign-digital-signage.md'));
  assert.ok(ai.markdownSource(FRONTEND, '/certified-hardware.md'));
  assert.ok(ai.markdownSource(FRONTEND, '/integrations/'), 'a section index is a published page too');
  assert.ok(ai.markdownSource(FRONTEND, '/solutions/'), 'the solutions hub is a section index too');
  assert.ok(ai.markdownSource(FRONTEND, '/solutions/emergency-alert-digital-signage.md'));
  assert.ok(ai.markdownSource(FRONTEND, '/legal/terms.md'));
});

test('⚠️ / and /index mean the LANDING page, not the dashboard shell', () => {
  // index.html is the SPA shell: a module loader with no prose in it. Resolving /index.md by filename
  // would hand an agent that file and call it our homepage.
  const home = ai.markdownSource(FRONTEND, '/');
  assert.ok(home.endsWith('landing.html'));
  assert.equal(ai.markdownSource(FRONTEND, '/index.md'), home);
  assert.equal(ai.markdownSource(FRONTEND, '/index.html'), null, 'the app shell is not a document');
});

test('nothing outside frontendDir is reachable', () => {
  for (const p of ['/../../etc/passwd.md', '/../server/config.js.md', '/..%2f..%2fetc%2fpasswd.md',
                   '/guides/../../../server/server.js.md', '/\0.md']) {
    assert.equal(ai.markdownSource(FRONTEND, p), null, `must refuse ${p}`);
  }
});

test('a page that does not exist resolves to nothing rather than an empty document', () => {
  assert.equal(ai.markdownSource(FRONTEND, '/no-such-page.md'), null);
});

// ───────────────────────────── the rendition itself ─────────────────────────────

const GUIDE = fs.readFileSync(path.join(FRONTEND, 'guides', 'brightsign-digital-signage.html'), 'utf8');
const RENDERED = md.toMarkdown(GUIDE, { url: `${BASE}/guides/brightsign-digital-signage.html`, origin: BASE });

test('⚠️ links survive, as absolute URLs', () => {
  /*
   * The first version stripped tags before converting inline markup, so every link inside a paragraph
   * became bare text with a stray space where the anchor had been. The document read perfectly well
   * and had no links in it — the failure nobody notices in review.
   *
   * Absolute, because a rendition is read away from the page it came from, often by something that
   * will never issue a second request to resolve a relative path.
   */
  const links = [...RENDERED.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)];
  assert.ok(links.length >= 5, `expected the guide's links, found ${links.length}`);
  for (const [, label, href] of links) {
    assert.ok(label.trim(), 'a link with no text is a link nobody can follow');
    assert.ok(/^(https?:\/\/|#)/.test(href), `relative link survived: ${href}`);
  }
  assert.ok(links.some(([, , h]) => h === `${BASE}/download/`), 'the downloads link is absolute');
});

test('structure survives: headings, lists, code and the table', () => {
  assert.match(RENDERED, /^# BrightSign Digital Signage CMS Setup/m, 'the title, without the suffix');
  assert.match(RENDERED, /^> Use a BrightSign player/m, 'the description as a blockquote');
  assert.match(RENDERED, new RegExp(`^Source: ${BASE.replace(/\//g, '\\/')}`, 'm'));
  assert.match(RENDERED, /^## /m);
  assert.match(RENDERED, /^- /m, 'list items');
  assert.match(RENDERED, /`roHtmlWidget`/, 'inline code');
  assert.match(RENDERED, /^\| .* \| .* \|$/m, 'the command-parity table');
  assert.match(RENDERED, /```/, 'the provisioning JSON block');
});

test('nav, footer, scripts and inline SVG are gone', () => {
  // The chrome is identical on every page; repeating it in every rendition is most of the bytes and
  // none of the content.
  assert.ok(!/Sign In/.test(RENDERED), 'nav links');
  assert.ok(!/All rights reserved/.test(RENDERED), 'footer');
  assert.ok(!/<svg|viewBox|<script|application\/ld\+json/.test(RENDERED), 'markup that is not prose');
  assert.ok(!/<[a-z][^>]*>/i.test(RENDERED), `raw HTML survived: ${(RENDERED.match(/<[a-z][^>]*>/i) || [])[0]}`);
});

test('entities are decoded, including the ones this site actually uses', () => {
  assert.equal(md.decodeEntities('a &middot; b'), 'a · b');
  assert.equal(md.decodeEntities('&mdash;&rarr;&copy;&deg;&bull;'), '—→©°•');
  assert.equal(md.decodeEntities('5 &lt; 6 &amp;&amp; 7 &gt; 6'), '5 < 6 && 7 > 6');
  // ⚠️ Ampersand last: decoding it first turns "&amp;lt;" into "<" and invents a tag.
  assert.equal(md.decodeEntities('&amp;lt;script&amp;gt;'), '&lt;script&gt;');
  assert.ok(!/&[a-z]+;/.test(RENDERED), `an undecoded entity reached the output: ${(RENDERED.match(/&[a-z]+;/) || [])[0]}`);
});

test('the homepage renders as prose, not as a script dump', () => {
  // Filled the way sendMarkdown fills it (plan tokens from the plans table; here the built-in plans).
  const html = require('../lib/plan-copy').fill(fs.readFileSync(path.join(FRONTEND, 'landing.html'), 'utf8'), {});
  const home = md.toMarkdown(html, { url: BASE + '/', origin: BASE });
  // The hero and the FAQ, which are the prose an agent came for.
  assert.match(home, /Turn every screen into a living display\./);
  assert.match(home, /14-day Pro trial: up to \d+ screens, no credit card\./);
  assert.match(home, /Do screens keep playing if the internet goes down\?/);
  // The homepage carries JSON-LD, a stats fetch, a sale countdown and the contact form's handlers;
  // none of it is prose.
  assert.ok(!/@context|fetch\(|function |=>|getElementById/.test(home), 'script content leaked into the rendition');
  assert.ok(!/\{\{/.test(home), 'an unfilled plan token reached the rendition');
  assert.ok(home.length > 2000 && home.length < 60000, `implausible size: ${home.length}`);
});

// ───────────────────────────── the discovery documents ─────────────────────────────

test('the API catalogue points only at things we serve', () => {
  const cat = ai.apiCatalog(BASE);
  const entry = cat.linkset[0];
  assert.equal(entry['service-desc'][0].href, `${BASE}/openapi.yaml`);
  assert.equal(entry['service-doc'][0].href, `${BASE}/docs`);
  // Each local href must correspond to a route that exists in server.js.
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const hrefs = JSON.stringify(cat).match(new RegExp(`${BASE}/[^"]*`, 'g')) || [];
  for (const href of hrefs) {
    const p = href.slice(BASE.length);
    // A path is served either by a handler (app.get) or by a mounted router (app.use) — /mcp is the
    // second. Accept both, or the test refuses a URL that is demonstrably live.
    const esc = p.replace(/\//g, '\\/');
    assert.ok(
      new RegExp(`app\\.(get|use)\\(\\s*\\[?'${esc}'`).test(server),
      `the catalogue advertises ${p}, which no route serves`
    );
  }
  // And the OpenAPI file it names is really there — CI lints it, so it cannot silently rot.
  assert.ok(fs.existsSync(path.join(__dirname, '..', '..', 'docs', 'openapi.yaml')));
});

test('auth.md describes the auth we actually implement, and says what is impossible', () => {
  const doc = ai.authMarkdown(BASE);
  const tokenSrc = fs.readFileSync(path.join(__dirname, '..', 'middleware', 'apiToken.js'), 'utf8');

  // The prefix and header shape must match the middleware, or every agent that reads this fails 401.
  assert.match(doc, /Authorization: Bearer st_/);
  assert.match(tokenSrc, /TOKEN_PREFIX = 'st_'/);
  for (const scope of ['read', 'write', 'full']) assert.ok(doc.includes('`' + scope + '`'));

  // ⚠️ The most useful sentence in the document is the one saying an agent CANNOT get a token. Without
  // it, a capable agent burns its retries hunting for a registration endpoint that does not exist.
  assert.match(doc, /no OAuth flow/i);
  assert.match(doc, /no way for an agent to obtain a token on its own/i);
  assert.match(doc, /A `401` from an endpoint you believe you should reach/);
  // And it must not promise a flow we do not run.
  assert.ok(!/client_credentials|\/oauth\/token|dynamic client registration/i.test(doc));
});

test('the Link header advertises the catalogue, the spec and the rendition', () => {
  const plain = ai.linkHeader(BASE);
  assert.match(plain, /rel="api-catalog"/);
  assert.match(plain, /rel="service-desc"/);
  assert.match(plain, /rel="service-doc"/);
  assert.match(plain, /rel="describedby"/);
  assert.ok(!/rel="alternate"/.test(plain), 'no markdown alternate for a page that has none');

  const withMd = ai.linkHeader(BASE, { markdownOf: '/guides/x.md' });
  assert.match(withMd, /<https:\/\/screentinker\.com\/guides\/x\.md>; rel="alternate"; type="text\/markdown"/);
  // Every URI reference in a Link header is angle-bracketed; an unbracketed one is silently dropped.
  for (const part of withMd.split(', ')) assert.match(part, /^<[^>]+>;/, `not bracketed: ${part}`);
});

// ───────────────────────────── robots.txt ─────────────────────────────

test('robots.txt declares Content Signals without losing a single existing directive', () => {
  const robots = fs.readFileSync(path.join(FRONTEND, 'robots.txt'), 'utf8');
  assert.match(robots, /^Content-Signal: search=yes, ai-input=yes, ai-train=yes$/m);
  // ⚠️ The signal must appear INSIDE the User-agent group as well as at the top: a parser that only
  // reads groups would otherwise never see it.
  const group = robots.slice(robots.indexOf('User-agent: *'));
  assert.match(group, /^Content-Signal:/m);

  // The directives that were already there are what keeps crawlers out of the app surfaces.
  for (const d of ['User-agent: *', 'Allow: /', 'Disallow: /api/', 'Disallow: /app',
                   'Disallow: /player', 'Disallow: /uploads/', 'Sitemap: https://screentinker.com/sitemap.xml']) {
    assert.ok(robots.includes(d), `robots.txt lost: ${d}`);
  }
});

test('llms.txt names every solutions and integrations page, and nothing that does not exist', () => {
  const llms = fs.readFileSync(path.join(FRONTEND, 'llms.txt'), 'utf8');
  for (const dir of ['solutions', 'integrations']) {
    const linked = (llms.match(new RegExp(`https://screentinker\\.com/${dir}/[a-z0-9-]+\\.html`, 'g')) || [])
      .map((u) => u.split('/').pop());
    for (const g of new Set(linked)) {
      assert.ok(fs.existsSync(path.join(FRONTEND, dir, g)), `llms.txt links ${dir}/${g}, which does not exist`);
    }
    for (const f of fs.readdirSync(path.join(FRONTEND, dir)).filter((f) => f.endsWith('.html') && f !== 'index.html')) {
      assert.ok(linked.includes(f), `llms.txt does not mention ${dir}/${f}`);
    }
    assert.ok(llms.includes(`https://screentinker.com/${dir}/)`), `llms.txt should link the ${dir} hub`);
  }
});

test('llms.txt names the guides that exist and no others', () => {
  const llms = fs.readFileSync(path.join(FRONTEND, 'llms.txt'), 'utf8');
  const guides = (llms.match(/https:\/\/screentinker\.com\/guides\/[a-z0-9-]+\.html/g) || [])
    .map((u) => u.split('/').pop());
  assert.ok(guides.length >= 9, `expected every guide to be listed, found ${guides.length}`);
  for (const g of new Set(guides)) {
    assert.ok(fs.existsSync(path.join(FRONTEND, 'guides', g)), `llms.txt links a guide that does not exist: ${g}`);
  }
  // And the reverse: a guide nobody links from here is a guide an agent will not find.
  // index.html is the hub, published as /guides/ (its canonical URL), not as a guide of its own.
  for (const f of fs.readdirSync(path.join(FRONTEND, 'guides')).filter((f) => f.endsWith('.html') && f !== 'index.html')) {
    assert.ok(guides.includes(f), `llms.txt does not mention guides/${f}`);
  }
  assert.ok(llms.includes('https://screentinker.com/guides/)'), 'llms.txt links the guides hub');
  assert.match(llms, /append `\.md`/, 'it should say how to get the plain-text form');
  // ⚠️ and must not promise Accept negotiation: page URLs answer HTML only (cdn-cache-poisoning.test.js).
  assert.doesNotMatch(llms, /send\s+`Accept: text\/markdown`/, 'Accept negotiation was removed; do not advertise it');
});
