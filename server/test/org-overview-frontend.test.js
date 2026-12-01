'use strict';

/*
 * All organizations (frontend/js/views/org-overview.js). Organization, workspace and screen names
 * are other people's data, and stored XSS into the dashboard origin is a repeat finding in this
 * repo, so the page is held to one rule: user data reaches the DOM through textContent only.
 * There is no DOM in this suite, so these read the source, as dashboard-stored-xss-sinks does.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FRONTEND = path.join(__dirname, '..', '..', 'frontend');
const read = (p) => fs.readFileSync(path.join(FRONTEND, p), 'utf8');
const view = read('js/views/org-overview.js').replace(/^[ \t]*\/\*[\s\S]*?\*\//gm, '');

test('user data never reaches innerHTML: the only HTML is the static skeleton, every value through esc(t(...))', () => {
  assert.doesNotMatch(view, /insertAdjacentHTML|outerHTML|document\.write/);
  const sinks = view.match(/\.innerHTML\s*=/g) || [];
  assert.equal(sinks.length, 1, 'one innerHTML assignment: the skeleton in render()');
  const at = view.indexOf('.innerHTML =');
  const tpl = view.slice(view.indexOf('`', at), view.indexOf('`;', at) + 1);
  const exprs = tpl.match(/\$\{[^}]*\}/g) || [];
  assert.ok(exprs.length > 0);
  for (const e of exprs) assert.match(e, /^\$\{esc\(t\('[\w.]+'\)\)\}$/, `skeleton interpolation must be esc(t('key')): ${e}`);
  // The element helper sets text, never markup.
  const helper = view.slice(view.indexOf('function h('), view.indexOf('function ago('));
  assert.doesNotMatch(helper, /innerHTML/);
  assert.match(helper, /textContent/);
  assert.match(helper, /createTextNode/);
  // esc is imported where it is used.
  assert.match(view, /import \{[^}]*\besc\b[^}]*\} from '\.\.\/utils\.js'/);
});

test('names from the server are only ever handed to the helper as text', () => {
  for (const field of ['o.name', 'w.name', 's.name']) {
    const uses = view.split(field).length - 1;
    assert.ok(uses >= 1, field);
    assert.match(view, new RegExp(`text: ${field.replace('.', '\\.')}\\b`), `${field} goes in as text`);
  }
  assert.doesNotMatch(view, /`[^`]*\$\{\s*(o|w|s)\.name/, 'no name inside a template literal');
});

test('the page is reachable, hidden by default, and switches with the existing switch function', () => {
  const app = read('js/app.js');
  assert.match(app, /hash === '#\/organizations'[\s\S]{0,200}orgOverview\.render\(app\)/);
  const html = read('index.html');
  assert.match(html, /<li id="orgOverviewNavItem" style="display:none"><a href="#\/organizations"/);
  assert.match(app, /orgOverviewNav\.style\.display = showOrgOverview\(user\)/);
  assert.match(view, /import \{ switchWorkspaceTo \} from '\.\.\/components\/corporate-ui\.js'/);
  const utils = read('js/utils.js');
  const fn = utils.slice(utils.indexOf('export function showOrgOverview'), utils.indexOf('export function isPlatformAdmin'));
  assert.match(fn, /accessible_workspaces\.length > 1/, 'hidden for a single-workspace user');
  const api = read('js/api.js');
  assert.match(api, /\/organizations\/overview\?/);
  assert.match(api, /\/organizations\/overview\/workspaces\/\$\{encodeURIComponent\(wsId\)\}\/screens\?/);
});

test('every string the page uses is in en.js, and the organization explanation is there', () => {
  const en = read('js/i18n/en.js');
  const keys = new Set([...view.matchAll(/\bt\('([\w.]+)'/g)].map((m) => m[1]));
  for (const m of view.matchAll(/\btn\('([\w.]+)'/g)) { keys.add(m[1] + '_one'); keys.add(m[1] + '_other'); }
  for (const k of keys) assert.ok(en.includes(`'${k}':`), `en.js is missing ${k}`);
  assert.match(en, /'orgov\.what_is_org': 'An organization is one business: its workspaces, screens, people and billing\.'/);
});
