'use strict';

// The dashboard does not use the browser's prompt(), confirm() or alert(). They look foreign, are
// not styled or laid out by the app, block the whole page, and cannot be driven the way the app's
// own dialogs can (focus kept inside, Escape, everything behind them inert, focus returned).
// components/library/dialog.js has the replacements: confirmDialog, promptDialog, alertDialog.
//
// This fails on a native call anywhere in frontend/js, written bare (`confirm(x)`) or through
// window (`window.prompt(x)`). Comments are skipped, and so is a file's own function or variable of
// the same name (type-to-confirm-modal.js has a local `confirm()`). i18n/ holds strings only.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const JS = path.join(__dirname, '..', '..', 'frontend', 'js');
const EXEMPT_DIRS = new Set(['i18n']);
const NAMES = ['prompt', 'confirm', 'alert'];

function files(dir, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) { if (!(rel === '' && EXEMPT_DIRS.has(e.name))) out.push(...files(path.join(dir, e.name), r)); }
    else if (/\.(js|mjs)$/.test(e.name)) out.push(r);
  }
  return out;
}

// Blank comments (keeping line numbers): block comments, HTML comments inside templates, whole-line
// `//` comments, and a trailing `// ...` that follows code (a `//` right after `:` is a URL).
function stripComments(src) {
  const blank = (m) => m.replace(/[^\n]/g, ' ');
  return src
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(/^[ \t]*\/\/.*$/gm, blank)
    .replace(/(^|[^:\\'"`])\/\/ .*$/gm, (m, pre) => pre + blank(m.slice(pre.length)));
}

function nativeCalls(src) {
  const body = stripComments(src);
  const lines = body.split('\n');
  const hits = [];
  for (const name of NAMES) {
    // A local function or variable of this name makes a bare call that one, not the browser's.
    const local = new RegExp(`(?:function\\s+${name}\\s*\\(|(?:const|let|var)\\s+${name}\\b)`).test(body);
    const res = [new RegExp(`\\bwindow\\s*\\.\\s*${name}\\s*\\(`, 'g')];
    if (!local) res.push(new RegExp(`(^|[^\\w$.])${name}\\s*\\(`, 'g'));
    for (const re of res) {
      for (const m of body.matchAll(re)) {
        const line = body.slice(0, m.index + m[0].length).split('\n').length;
        hits.push(`${line}: ${lines[line - 1].trim().slice(0, 160)}`);
      }
    }
  }
  return hits;
}

test('frontend/js calls no native prompt(), confirm() or alert()', () => {
  const found = [];
  for (const rel of files(JS)) {
    for (const h of nativeCalls(fs.readFileSync(path.join(JS, rel), 'utf8'))) found.push(`frontend/js/${rel}:${h}`);
  }
  assert.deepEqual(found, [], 'use confirmDialog / promptDialog / alertDialog from components/library/dialog.js:\n' + found.join('\n'));
});

test('the matcher catches the shapes it is meant to catch, and only those', () => {
  assert.equal(nativeCalls('if (!confirm(t("x"))) return;').length, 1);
  assert.equal(nativeCalls('const n = window.prompt("Name", "a");').length, 1);
  assert.equal(nativeCalls('catch (e) { alert(e.message); }').length, 1);
  assert.equal(nativeCalls('await confirmDialog({ message: m });').length, 0);
  assert.equal(nativeCalls('// we used to call confirm(x) here').length, 0);
  assert.equal(nativeCalls('/* not prompt() */ x();').length, 0);
  assert.equal(nativeCalls('obj.confirm(1); promptDialog({});').length, 0);
  assert.equal(nativeCalls('async function confirm() {}\nconfirm();').length, 0);
  assert.equal(nativeCalls('async function confirm() {}\nwindow.confirm(1);').length, 1);
});

test('the dialog helpers exist beside confirmDialog', () => {
  const src = fs.readFileSync(path.join(JS, 'components', 'library', 'dialog.js'), 'utf8');
  for (const fn of ['confirmDialog', 'promptDialog', 'alertDialog']) {
    assert.match(src, new RegExp(`export function ${fn}\\(`), fn);
  }
});
