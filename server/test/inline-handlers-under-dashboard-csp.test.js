'use strict';

// The dashboard's CSP (server.js DASHBOARD_CSP) has script-src-attr 'none': the browser refuses
// every inline event handler attribute (onclick=, onerror=, onload=, ...). That is what keeps an
// HTML injection through a name or a device field from running script, and it also means an inline
// handler added to a page under that policy is a dead button with nothing in any log but the
// console. This pins both halves: the policy, and no inline handler in a file it covers.
//
// Covered: everything under frontend/ (the dashboard, the guides, pricing, the public pages) except
// what server.js serves without the policy: landing.html and / (their own inline script), flash/
// (the vendored esp-web-tools page), and vendor/ (third-party bundles, not our markup).

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const FRONTEND = path.join(ROOT, 'frontend');
const EXEMPT_DIRS = new Set(['vendor', 'flash']);
const EXEMPT_FILES = new Set(['landing.html']);

function files(dir, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) { if (!(rel === '' && EXEMPT_DIRS.has(e.name))) out.push(...files(path.join(dir, e.name), r)); }
    else if (/\.(html|js|mjs)$/.test(e.name) && !(rel === '' && EXEMPT_FILES.has(e.name))) out.push(r);
  }
  return out;
}

// Comments describe old bugs (`<img onerror=...>`) and are not markup. Only comments that start a
// line are removed, so a `//` inside a URL or a `/*` inside accept="image/*" is never taken for one.
// Blanked rather than cut, so the line numbers in a failure are the file's own.
function stripComments(src) {
  const blank = (m) => m.replace(/[^\n]/g, ' ');
  return src
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/^[ \t]*\/\*[\s\S]*?\*\//gm, blank)
    .replace(/^[ \t]*(\/\/|\*).*$/gm, blank);
}

// An on* attribute: inside a tag (`<button ... onclick=`), or written as an attribute anywhere a
// template builds one (` onclick="` with whitespace before it). A JS property (`el.onclick =`) or a
// variable (`const onload =`) has no whitespace-then-quote shape and is not matched.
const IN_TAG = /<[a-zA-Z][^<>]*?\son[a-z]{3,}\s*=/g;
const AS_ATTR = /\son[a-z]{3,}\s*=\s*\\?["'`]/g;

function inlineHandlers(src) {
  const body = stripComments(src);
  const hits = new Set();
  for (const re of [IN_TAG, AS_ATTR]) {
    for (const m of body.matchAll(re)) {
      const line = body.slice(0, m.index + m[0].length).split('\n').length;
      hits.add(line + ': ' + body.split('\n')[line - 1].trim().slice(0, 160));
    }
  }
  return [...hits];
}

test('the scanner sees an inline handler (guards the guard)', () => {
  assert.equal(inlineHandlers('<button class="b" onclick="go()">x</button>').length, 1);
  assert.equal(inlineHandlers('x.innerHTML = `<img src="${u}" onerror="this.remove()">`;').length, 1);
  assert.equal(inlineHandlers("h += '<a href=\"#\" onmouseover=\\'x()\\'>';").length, 1);
  assert.equal(inlineHandlers('<input type="file" accept="image/*" onchange="f()">').length, 1);
  assert.equal(inlineHandlers('el.onclick = () => go();\nconst onload = 1;\nbtn.onerror=null;').length, 0);
  assert.equal(inlineHandlers('/*\n * a `<img onerror=...>` ran script\n */\n// <b onclick="x">\n').length, 0);
});

test('no file served under the dashboard CSP has an inline event handler attribute', () => {
  const found = [];
  const all = files(FRONTEND);
  assert.ok(all.includes('index.html') && all.includes('pricing.html') && all.includes('js/views/dashboard.js'), 'the scan reaches the dashboard');
  for (const rel of all) {
    for (const hit of inlineHandlers(fs.readFileSync(path.join(FRONTEND, rel), 'utf8'))) found.push(`frontend/${rel}:${hit}`);
  }
  assert.deepEqual(found, [], 'script-src-attr is \'none\' on these pages, so an inline handler never runs. '
    + 'Bind it with addEventListener (or a data-* attribute and a delegated listener) instead:\n' + found.join('\n'));
});

test('the dashboard CSP refuses inline handlers, and the exempt paths are the ones skipped above', () => {
  const server = fs.readFileSync(path.join(ROOT, 'server', 'server.js'), 'utf8');
  const csp = server.slice(server.indexOf('const DASHBOARD_CSP = {'), server.indexOf('};', server.indexOf('const DASHBOARD_CSP = {')));
  assert.match(csp, /scriptSrcAttr:\s*\["'none'"\]/);
  assert.doesNotMatch(csp, /scriptSrcAttr:[^\]]*unsafe-inline/);
  // If one of these stops being exempt, its files must join the scan (and lose their inline handlers).
  assert.match(server, /req\.path === '\/landing\.html'\) return exempt\(\)/);
  assert.match(server, /req\.path === '\/flash' \|\| req\.path\.startsWith\('\/flash\/'\)\) return exempt\(\)/);
});
