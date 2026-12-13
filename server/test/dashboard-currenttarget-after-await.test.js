'use strict';

/*
 * event.currentTarget is null once the event has finished dispatching, which for an async handler
 * is the moment it first awaits. The playlist editor's "Add hold screen" dialog read it after an
 * await to re-enable its button on failure: the catch threw "Cannot set properties of null" and
 * the button stayed disabled for good. This scans the dashboard for any async handler that reads
 * e.currentTarget (or evt./event.) after its first await. Keep the element in a const first.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FRONTEND = path.join(__dirname, '..', '..', 'frontend', 'js');

function sourceFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'i18n' && e.name !== 'vendor') out.push(...sourceFiles(p)); }
    else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}

// The body of the block starting at src[open] === '{', comments left out, braces inside strings and
// template literals (with nested ${...}) ignored. Good enough for this codebase; null when unsure.
function blockAt(src, open) {
  let out = '';
  let depth = 0;
  const stack = [];   // template literal nesting: depth at which each ${ opened
  let i = open;
  let mode = 'code';
  for (; i < src.length; i++) {
    const c = src[i], n = src[i + 1];
    if (mode === 'line') { if (c === '\n') mode = 'code'; continue; }
    if (mode === 'block') { if (c === '*' && n === '/') { mode = 'code'; i++; } continue; }
    if (!((c === '/' && (n === '/' || n === '*')) && mode === 'code')) out += c;
    if (mode === "'" || mode === '"') { if (c === '\\') { i++; continue; } if (c === mode) mode = 'code'; continue; }
    if (mode === '`') {
      if (c === '\\') { i++; continue; }
      if (c === '`') { mode = 'code'; continue; }
      if (c === '$' && n === '{') { stack.push(depth); depth++; i++; mode = 'code'; }
      continue;
    }
    if (c === '/' && n === '/') { mode = 'line'; i++; continue; }
    if (c === '/' && n === '*') { mode = 'block'; i++; continue; }
    if (c === "'" || c === '"' || c === '`') { mode = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (stack.length && stack[stack.length - 1] === depth) { stack.pop(); mode = '`'; continue; }
      if (depth === 0) return out.slice(1, -1);
    }
  }
  return null;
}

function offenders(src) {
  const found = [];
  const re = /async\s*(?:function\s*\w*\s*)?\(\s*(e|ev|evt|event)\s*\)\s*(?:=>\s*)?\{/g;
  let m;
  while ((m = re.exec(src))) {
    const body = blockAt(src, m.index + m[0].length - 1);
    if (!body) continue;
    const firstAwait = body.search(/\bawait\b/);
    if (firstAwait < 0) continue;
    const after = body.slice(firstAwait);
    if (new RegExp(`\\b${m[1]}\\.currentTarget\\b`).test(after)) {
      found.push(src.slice(0, m.index).split('\n').length);
    }
  }
  return found;
}

test('the scanner catches the shape it is meant to catch', () => {
  assert.deepEqual(offenders("b.addEventListener('click', async (e) => { e.currentTarget.disabled = true; await x(); e.currentTarget.disabled = false; });"), [1]);
  assert.deepEqual(offenders("b.addEventListener('click', async (e) => { const btn = e.currentTarget; await x(`${y}`); btn.disabled = false; });"), []);
});

test('no async dashboard handler reads e.currentTarget after an await', () => {
  const bad = [];
  for (const f of sourceFiles(FRONTEND)) {
    for (const line of offenders(fs.readFileSync(f, 'utf8'))) bad.push(`${path.relative(FRONTEND, f)}:${line}`);
  }
  assert.deepEqual(bad, [], 'read the element into a const before the first await');
});
