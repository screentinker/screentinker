'use strict';

/*
 * Member groups in the Simple view (and so the Manager app): frontend/js/lib/hidden-pages.js maps
 * each Simple task to the page that owns its work, never hides the Simple home, and takes links to
 * hidden pages out of a Simple page. The router and the Simple home call these (app.js,
 * views/simple-home.js), and the Manager app's Gallery share checks hidden_pages itself.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FRONT = path.join(__dirname, '..', '..', 'frontend', 'js');
let F;
const load = async () => (F = F || await import('../../frontend/js/lib/hidden-pages.js'));
const user = (hidden) => ({ hidden_pages: hidden });

test('every Simple task belongs to a page a group can hide; help and passkey to none', async () => {
  await load();
  const expect = {
    '#/simple/change': 'playlists', '#/simple/change?device=x': 'playlists',
    '#/simple/upload?ids=a,b': 'content', '#/simple/import': 'content',
    '#/simple/sign': 'slides', '#/simple/ai-setup': 'slides', '#/simple/brand': 'slides',
    '#/simple/news': 'widgets', '#/simple/requests': 'requests', '#/simple/requests/new': 'requests',
    '#/simple/team': 'members', '#/simple/share?device=x': 'dashboard',
  };
  for (const [hash, page] of Object.entries(expect)) {
    assert.equal(F.simpleTaskPage(hash), page, hash);
    assert.ok(F.HIDEABLE_PAGES.includes(page), page);
  }
  for (const hash of ['#/', '#/simple/help', '#/simple/passkey', '#/simple/changes-log', '#/content']) {
    assert.equal(F.simpleTaskPage(hash), null, hash);
  }
});

test('the Simple home is never hidden; the same address in Advanced view is', async () => {
  await load();
  const u = user(['dashboard', 'content']);
  assert.equal(F.hiddenPageForAddress(u, '#/', { simple: true }), null);
  assert.equal(F.hiddenPageForAddress(u, '#/', { simple: false }), 'dashboard');
  assert.equal(F.hiddenPageForAddress(u, '#/simple/upload', { simple: true }), 'content');
  assert.equal(F.hiddenPageForAddress(u, '#/simple/share', { simple: true }), 'dashboard');
  assert.equal(F.hiddenPageForAddress(u, '#/simple/sign', { simple: true }), null);
  assert.equal(F.hiddenPageForAddress(u, '#/content', { simple: true }), 'content', 'an Advanced page opened from Simple view');
  assert.equal(F.homeHashFor(u, { simple: true }), '#/');
  assert.equal(F.homeHashFor(u), '#/playlists', 'Advanced: the first page they can see');
  assert.equal(F.homeHashFor(user([])), '#/');
  assert.equal(F.homeHashFor(user(['dashboard', 'content', 'playlists', 'slides', 'schedule', 'layouts', 'templates', 'widgets', 'reports'])), '#/help');
});

/* A few elements of a DOM, enough for pruneHiddenLinks. */
function el(tag, attrs = {}, classes = [], parent = null) {
  const e = {
    tag, attrs: { ...attrs }, classes: new Set(classes), parent, children: [], removed: false,
    getAttribute: (n) => (n in e.attrs ? e.attrs[n] : null),
    removeAttribute: (n) => { delete e.attrs[n]; },
    classList: { contains: (c) => e.classes.has(c) },
    closest: (sel) => { for (let p = e; p; p = p.parent) if (sel.startsWith('.') && p.classes.has(sel.slice(1))) return p; return null; },
    remove: () => { e.removed = true; },
    querySelectorAll: () => {
      const out = [];
      const walk = (n) => { for (const c of n.children) { if (c.tag === 'a' && String(c.attrs.href || '').startsWith('#/') && !c.removed) out.push(c); walk(c); } };
      walk(e);
      return out;
    },
  };
  if (parent) parent.children.push(e);
  return e;
}

test('pruneHiddenLinks: tiles and menu entries go, a screen card stays without its link, an offer goes whole', async () => {
  await load();
  const root = el('div');
  const upload = el('a', { href: '#/simple/upload' }, ['simple-task'], root);
  const sign = el('a', { href: '#/simple/sign' }, ['simple-task'], root);
  const help = el('a', { href: '#/simple/help' }, ['simple-task'], root);
  const add = el('a', { href: '#/add-screen' }, ['simple-task'], root);
  const card = el('a', { href: '#/simple/change?device=d1', title: 'Change' }, ['simple-screen'], root);
  const offer = el('p', {}, ['simple-import-offer'], root);
  const importLink = el('a', { href: '#/simple/import' }, [], offer);
  F.pruneHiddenLinks(root, user(['content', 'playlists', 'dashboard']));
  assert.equal(upload.removed, true);
  assert.equal(add.removed, true, '#/add-screen belongs to Screens');
  assert.equal(sign.removed, false);
  assert.equal(help.removed, false);
  assert.equal(card.removed, false, 'the screen card stays');
  assert.equal(card.getAttribute('href'), null, 'without its link into a hidden task');
  assert.equal(offer.removed, true, 'the import offer goes with its sentence');
  assert.equal(importLink.removed, false);
  // Nothing hidden: nothing touched.
  const r2 = el('div'); const a2 = el('a', { href: '#/simple/upload' }, ['simple-task'], r2);
  F.pruneHiddenLinks(r2, user([]));
  assert.equal(a2.removed, false);
});

test('wiring: the router checks Simple tasks, and the Simple home prunes its links', () => {
  const app = fs.readFileSync(path.join(FRONT, 'app.js'), 'utf8');
  const simpleBranch = app.slice(app.indexOf('if (isSimpleMode() && simpleHome.isSimpleRoute(hash)) {'));
  assert.match(simpleBranch.slice(0, 600), /hiddenPageForAddress\(getCurrentUser\(\), hash, \{ simple: true \}\)/);
  const home = fs.readFileSync(path.join(FRONT, 'views', 'simple-home.js'), 'utf8');
  assert.match(home, /import \{ pruneHiddenLinks, isPageHidden \} from '\.\.\/lib\/hidden-pages\.js'/);
  const shell = home.slice(home.indexOf('export function shell('), home.indexOf('export function shell(') + 4000);
  assert.match(shell, /pruneHiddenLinks\(container, u\)/, 'every Simple page drawn by shell() is pruned');
  assert.match(home, /const screensHidden = limited \|\| isPageHidden\(cachedUser\(\), 'dashboard'\)/);
});

test('the Manager app refuses a Gallery upload when Content is hidden, before uploading', () => {
  const act = fs.readFileSync(path.join(__dirname, '..', '..', 'android-admin', 'app', 'src', 'main', 'java', 'com', 'screentinker', 'manager', 'MainActivity.kt'), 'utf8');
  const i = act.indexOf('ShareUploader.uploadsHidden(origin, token)');
  assert.ok(i > 0);
  assert.ok(i < act.indexOf('ShareUploader.upload(contentResolver'), 'checked before the upload starts');
});
