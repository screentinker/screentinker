'use strict';

/*
 * A LINK TO A SECTION OF A GUIDE LANDS ON THAT SECTION.
 *
 * #970's first draft replaced a stretch of the users and roles guide and took two unrelated sections
 * with it ("Make changes wait for approval", "Sign-in security"), while another guide and the page's
 * own structured data still pointed at #approval. Every `/guides/<page>.html#<id>` link and every
 * structured-data "url" with a fragment, in every guide, must name an id that exists on that page.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const GUIDES = path.join(__dirname, '..', '..', 'frontend', 'guides');
const pages = fs.readdirSync(GUIDES).filter((f) => f.endsWith('.html'));
const idsOf = new Map(pages.map((f) => [f, new Set([...fs.readFileSync(path.join(GUIDES, f), 'utf8').matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]))]));

test('every link to a section of a guide names a section that exists', () => {
  const broken = [];
  let checked = 0;
  for (const f of pages) {
    const src = fs.readFileSync(path.join(GUIDES, f), 'utf8');
    const links = [
      ...[...src.matchAll(/href="\/guides\/([a-z0-9-]+)(?:\.html)?#([^"]+)"/g)].map((m) => [m[1], m[2]]),
      ...[...src.matchAll(/"url":\s*"https:\/\/screentinker\.com\/guides\/([a-z0-9-]+)(?:\.html)?#([^"]+)"/g)].map((m) => [m[1], m[2]]),
      ...[...src.matchAll(/href="#([^"]+)"/g)].map((m) => [f.replace(/\.html$/, ''), m[1]]),
    ];
    for (const [page, id] of links) {
      const ids = idsOf.get(page + '.html');
      if (!ids) continue;   // a page that is not a guide file: not this test's business
      // #key=value is page state read by the page's script (the calculator's #scenario=sso-22), not a section.
      if (/^[a-z][a-z0-9_-]*=[a-z0-9_-]+$/.test(id)) continue;
      checked++;
      if (!ids.has(id)) broken.push(`${f}: ${page}.html#${id}`);
    }
  }
  assert.ok(checked > 5, 'the scan found the links it is meant to check');
  assert.deepEqual(broken, []);
});

test('the users and roles guide keeps its approval and sign-in sections (#970)', () => {
  const ids = idsOf.get('digital-signage-users-roles.html');
  for (const id of ['organization', 'org-roles', 'approval', 'sign-in', 'faq']) assert.ok(ids.has(id), id);
});
