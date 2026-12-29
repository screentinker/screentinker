'use strict';

/*
 * Dashboard text goes through t('key'), or a translator cannot reach it (#1075).
 *
 * The key checks in i18n-keys-exist.test.js only see strings that already call t(). A sentence typed
 * straight into a template, a toast or a confirm() is invisible to them, and #1075 found several
 * hundred of those: whole pages (Servers, the NOC, storage settings, Microsoft 365, the player debug
 * view) that rendered English in every language.
 *
 * This is a heuristic, kept deliberately narrow so it stays quiet: it only looks at the places a
 * sentence is shown to someone (markup text between tags, textContent, toasts, confirm/alert, and the
 * title/placeholder/aria-label attributes), and only flags text that reads as English words. URLs,
 * example inputs, brand names and the like are skipped by shape, and the few real exceptions are
 * listed in ALLOWED with the reason. A new hit means: put the words in en.js and call t().
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FRONTEND = path.join(__dirname, '..', '..', 'frontend', 'js');

/*
 * Standalone public pages that have no i18n wiring at all (they are served outside the dashboard and
 * do not load i18n.js). Wiring one up is its own piece of work; until then they are not dashboard text.
 */
const UNWIRED_PAGES = new Set([
  'agency-portal.js', 'guest-page.js', 'guest-cutout.js', 'templates-gallery.js', 'workspace-joined.js',
  'seg-net.js',
  // The public /pricing page (frontend/pricing.html), English like the homepage it moved from; it does
  // not load i18n.js. Its words were inline in landing.html before, which this scan never read.
  'pricing-page.js',
  // The cost calculator (/guides/digital-signage-without-per-screen-fees.html and /pricing) and the
  // marketing pages' attribution script: public English pages like pricing-page.js, no i18n.js.
  'cost-calculator.js', 'attribution.js',
]);

/*
 * Known exceptions, as "file: text". Each is text that LOOKS like a sentence but is not interface
 * copy. Keep this short; a growing list means the heuristic is wrong, not that strings may stay.
 */
const ALLOWED = new Set([
  // Product and algorithm names.
  'components/m365-settings.js: Google Drive',
  'components/m365-settings.js: Google Drive API',
  'components/storage-settings.js: Azure Blob',
  'views/device-detail.js: Floyd\u2013Steinberg',
  // Placeholders that show the SHAPE of an input (names, ids, lists a person types), not words to read.
  'components/ai-settings.js: contoso \u00b7 contoso.openai.azure.com',
  'components/bi-dashboard-editor.js: ReportSection1, ReportSection2',
  'views/admin-player-debug.js: Tizen, WebOS, AFTS...',
  'views/data-sources.js: hot-drinks, pastries',
  'views/settings.js: Acme SSO',
  // The starter HTML of a new custom widget: it is the user's own content once saved.
  'views/widgets.js: Hello World',
]);

function sourceFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'i18n' && e.name !== 'vendor') out.push(...sourceFiles(p)); }
    else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}

// Comments out, so a comment quoting old copy is not mistaken for the copy itself. Line-preserving.
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
}

// "Reads as English": at least two words of letters, and not something shaped like an input example.
function looksLikeCopy(s) {
  const text = s.trim();
  if (!text || /\$\{|\bt\(|\btn\(/.test(text)) return false;
  if (/:\/\/|@[a-z0-9-]+\.|^[#.\/]|\.(js|css|png|svg|json|ics|html)\b/i.test(text)) return false;   // URLs, emails, paths
  if (!/\s/.test(text)) return false;                                                              // one token: ids, slugs, Europe/London
  const words = text.match(/[A-Za-z]{2,}/g) || [];
  if (words.length < 2) return false;
  // Mostly words, not code: a sentence has spaces and few symbols.
  if ((text.match(/[{}();=<>[\]]/g) || []).length > 1) return false;
  return /^[A-Z]/.test(text) || /\s[a-z]{3,}\s/.test(` ${text} `);
}

const PATTERNS = [
  // Text between tags inside markup: >Some words here<
  { name: 'markup text', re: />([^<>`$]{4,})</g },
  // .textContent = 'words' / "words" / `words`
  { name: 'textContent', re: /\.(?:textContent|innerText)\s*=\s*(['"`])((?:(?!\1)[^\\\n]|\\.){4,})\1/g },
  // Toasts and native dialogs with a literal message.
  { name: 'message', re: /\b(?:showToast|confirm|alert|prompt)\(\s*(['"`])((?:(?!\1)[^\\\n]|\\.){4,})\1/g },
  // Attributes a person reads or hears.
  { name: 'attribute', re: /\b(?:title|placeholder|aria-label)=(["'])([^"'$<>{}]{4,})\1/g },
  { name: 'attribute', re: /\.(?:title|placeholder)\s*=\s*(['"`])((?:(?!\1)[^\\\n]|\\.){4,})\1/g },
];

function findHardcoded(src) {
  const hits = [];
  const code = stripComments(src);
  const lines = code.split('\n');
  lines.forEach((line, i) => {
    if (/console\.|^\s*import\b/.test(line)) return;
    for (const { name, re } of PATTERNS) {
      re.lastIndex = 0;
      for (const m of line.matchAll(re)) {
        const text = m[m.length - 1].replace(/\s+/g, ' ').trim();
        if (looksLikeCopy(text)) hits.push({ line: i + 1, kind: name, text });
      }
    }
  });
  return hits;
}

test('the heuristic catches the shapes #1075 was about, and skips the ones it should', () => {
  const caught = (s) => findHardcoded(s).map((h) => h.text);
  assert.deepEqual(caught('el.innerHTML = `<h3>Let another server report to this one</h3>`;'),
    ['Let another server report to this one']);
  assert.deepEqual(caught("btn.textContent = 'Saving...';"), []);       // one word: too little to judge
  assert.deepEqual(caught("btn.textContent = 'Saving changes...';"), ['Saving changes...']);
  assert.deepEqual(caught("showToast('Overlay cleared', 'success');"), ['Overlay cleared']);
  assert.deepEqual(caught("if (!confirm('Delete this wall? It cannot be undone.')) return;"),
    ['Delete this wall? It cannot be undone.']);
  assert.deepEqual(caught('<input placeholder="Customer name">'), ['Customer name']);
  assert.deepEqual(caught('<input placeholder="https://signage.example.com">'), []);
  assert.deepEqual(caught('<input placeholder="name@example.com">'), []);
  assert.deepEqual(caught('<span>${esc(t(\'servers.not_shared\'))}</span>'), []);
  assert.deepEqual(caught('// <h3>Old copy in a comment</h3>'), []);
  assert.deepEqual(caught("console.log('Upload finished for device');"), []);
});

test('dashboard text is not hardcoded English (#1075)', () => {
  const offenders = [];
  for (const file of sourceFiles(FRONTEND)) {
    const rel = path.relative(FRONTEND, file).split(path.sep).join('/');
    if (UNWIRED_PAGES.has(rel)) continue;
    for (const h of findHardcoded(fs.readFileSync(file, 'utf8'))) {
      if (ALLOWED.has(`${rel}: ${h.text}`)) continue;
      offenders.push(`${rel}:${h.line} [${h.kind}] ${h.text}`);
    }
  }
  assert.deepEqual(offenders, [],
    `these render in English whatever the language; move them into frontend/js/i18n/en.js and use t():\n  ${offenders.join('\n  ')}`);
});
