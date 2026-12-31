'use strict';

/*
 * #1192 scoped roles, the dashboard half (frontend/js/lib/scope-limits.js, docs/scoped-roles.md): a
 * person limited to some folders and playlists (/me `scope`) is not offered what the server always
 * refuses them. The server enforces every one of these whatever the dashboard shows; these tests hold
 * that the dashboard reads the limit from /me and hides the controls, never waiting for a refusal.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FRONT = path.join(__dirname, '..', '..', 'frontend', 'js');
const src = (rel) => fs.readFileSync(path.join(FRONT, rel), 'utf8');
let S, H;
const load = async () => {
  S = S || await import('../../frontend/js/lib/scope-limits.js');
  H = H || await import('../../frontend/js/lib/hidden-pages.js');
};

const LIMITED = { scope: { content_folders: [{ id: 'f1', name: 'Lobby' }], playlists: [{ id: 'p1', name: 'Lobby loop' }] }, hidden_pages: [] };
const FREE = { scope: null, hidden_pages: [] };

test('a limited person is read from /me scope, and nobody else is', async () => {
  await load();
  assert.equal(S.isScopeLimited(LIMITED), true);
  assert.equal(S.isScopeLimited(FREE), false);
  assert.equal(S.isScopeLimited({}), false, 'an older server without the field');
  assert.equal(S.isScopeLimited(null), false);
  assert.equal(S.isScopeLimitedNow(), false, 'no cached account (and never throws)');
});

test('add content: cameras, HDMI, document folders, stock, Canva and other systems are not offered', async () => {
  await load();
  for (const key of ['onvif', 'hdmi', 'migrate', 'doc', 'stock', 'canva']) {
    assert.equal(S.addSourceAllowed(LIMITED, key), false, key);
    assert.equal(S.addSourceAllowed(FREE, key), true, key);
  }
  for (const key of ['upload', 'url', 'youtube', 'stream']) assert.equal(S.addSourceAllowed(LIMITED, key), true, key);
  assert.match(src('components/library/add-content.js'), /list\.filter\(\(s\) => addSourceAllowed\(me, s\.key\)\)/);
});

test('the playlist content picker offers content only: no widgets, nested playlists or kiosk pages', async () => {
  await load();
  assert.equal(S.pickerTabAllowed(LIMITED, 'content'), true);
  for (const tab of ['widgets', 'playlists', 'kiosk']) {
    assert.equal(S.pickerTabAllowed(LIMITED, tab), false, tab);
    assert.equal(S.pickerTabAllowed(FREE, tab), true, tab);
  }
  const picker = src('components/content-picker.js');
  for (const tab of ['widgets', 'playlists', 'kiosk']) {
    const line = picker.split('\n').find((l) => l.includes(`data-tab="${tab}"`));
    assert.ok(line && line.includes('scopeLimited'), `${tab} tab is gated on the scope`);
  }
});

test('refused addresses are hidden in both views; content and playlists stay', async () => {
  await load();
  for (const h of ['#/add-screen', '#/add-screen?replaces=x', '#/simple/change', '#/simple/change?device=d', '#/simple/share',
    '#/simple/sign', '#/simple/news', '#/simple/requests', '#/simple/import', '#/simple/ai-setup', '#/migrate']) {
    assert.equal(S.scopeRefusesAddress(LIMITED, h), true, h);
    assert.equal(H.hiddenPageForAddress(LIMITED, h, { simple: true }), 'scope', h);
    assert.equal(H.hiddenPageForHash(LIMITED, h), 'scope', h);
    assert.equal(S.scopeRefusesAddress(FREE, h), false, h);
    assert.equal(H.hiddenPageForAddress(FREE, h, { simple: true }), null, h);
  }
  for (const h of ['#/content', '#/playlists', '#/playlists/p1', '#/simple/upload', '#/simple/help', '#/']) {
    assert.equal(H.hiddenPageForAddress(LIMITED, h, { simple: true }), null, h);
  }
});

test('Simple view: the tiles and links a limited person is refused are taken out', async () => {
  await load();
  const removed = [];
  const link = (href, cls = 'simple-task') => ({
    getAttribute: (k) => (k === 'href' ? href : null),
    classList: { contains: (c) => c === cls },
    closest: () => null,
    removeAttribute() {},
    remove: () => removed.push(href),
  });
  const links = ['#/add-screen', '#/simple/change', '#/simple/upload', '#/simple/sign', '#/simple/news', '#/simple/requests', '#/simple/help'].map((h) => link(h));
  const root = { querySelectorAll: () => links };
  H.pruneHiddenLinks(root, LIMITED);
  assert.deepEqual(removed.sort(), ['#/add-screen', '#/simple/change', '#/simple/news', '#/simple/requests', '#/simple/sign']);
  removed.length = 0;
  H.pruneHiddenLinks(root, FREE);
  assert.deepEqual(removed, [], 'nothing is taken from anyone else');
});

test('Advanced view: the refused controls are hidden by a stylesheet on a class of <html>', async () => {
  await load();
  const classes = new Set();
  const appended = [];
  const doc = {
    documentElement: { classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } },
    head: { appendChild: (el) => appended.push(el) },
    getElementById: (id) => appended.find((el) => el.id === id) || null,
    createElement: () => ({ id: '', textContent: '' }),
  };
  S.applyScopeClass(doc, LIMITED);
  assert.ok(classes.has(S.SCOPE_CLASS));
  assert.equal(appended.length, 1);
  S.applyScopeClass(doc, LIMITED);
  assert.equal(appended.length, 1, 'added once');
  for (const id of S.SCOPE_REFUSED_IDS) assert.ok(appended[0].textContent.includes(`html.${S.SCOPE_CLASS} #${id}`), id);
  // The History button (approval-actions.js, no id) is hidden by its attribute.
  // Reviews and history of their own items are theirs (docs/scoped-roles.md); restoring is refused.
  assert.ok(appended[0].textContent.includes(`html.${S.SCOPE_CLASS} .history-row [data-restore]`), 'restore button');
  assert.ok(!appended[0].textContent.includes('[data-history]'), 'the History button stays');
  assert.match(src('components/history-modal.js'), /class="history-row"[\s\S]*?data-restore=/, 'Restore sits in a history row');
  assert.match(src('views/slides.js'), /data-deck-row=[\s\S]*?data-dup=[\s\S]*?data-del=/, 'Duplicate and Delete sit in a deck row');
  S.applyScopeClass(doc, FREE);
  assert.ok(!classes.has(S.SCOPE_CLASS), 'taken off when the scope goes');
  // Every id names a real control of the dashboard, and the app applies the class from /me.
  const all = ['views/playlists.js', 'components/playlist-layout.js', 'views/slides.js'].map(src).join('\n');
  for (const id of S.SCOPE_REFUSED_IDS) assert.ok(all.includes(`id="${id}"`), `${id} exists`);
  for (const id of ['createPlaylistBtn', 'deletePlaylistBtn', 'addLayoutItemBtn', 'playlistLayoutRow', 'editRulesBtn']) {
    assert.ok(S.SCOPE_REFUSED_IDS.includes(id), id);
  }
  assert.match(src('app.js'), /applyScopeClass\(document, user\)/);
});

test('the first-screen checklist, playlist library folders and Canva are not offered', () => {
  const gs = src('components/getting-started.js');
  assert.match(gs, /if \(isScopeLimitedNow\(\)\) return hide\(\);/, 'mount asks nothing and shows nothing');
  assert.match(gs, /&& !isScopeLimitedNow\(\);/, 'shouldShow');
  const rl = src('components/library/resource-library.js');
  assert.match(rl, /if \(isScopeLimitedNow\(\)\) return false;/, 'no folder or bulk controls');
  assert.match(rl, /if \(isScopeLimitedNow\(\)\) \{ folders = \[\];/, 'no library folder request');
  const lib = src('views/content-library.js');
  assert.match(lib, /[^:] \{ label: t\('history\.button'\)/, 'the history of their own items is offered');
  assert.match(lib, /link && w && !isScopeLimitedNow\(\) \? \{ label: t\('canva\.sync_now'\)/);
  assert.match(lib, /anchor \? null : \{ label: t\('library\.folder\.rename'\)/, 'a granted folder is not renamed or deleted');
  assert.match(lib, /\$\{limited \? '' : `<option value="">/, 'no new folder at the root');
});

test('the member group summary says folder and playlist in the singular for one', async () => {
  const en = (await import('../../frontend/js/i18n/en.js')).default;
  assert.equal(en['member_groups.scope.n_folders_one'], '{n} folder');
  assert.equal(en['member_groups.scope.n_folders_other'], '{n} folders');
  assert.equal(en['member_groups.scope.n_playlists_one'], '{n} playlist');
  assert.equal(en['member_groups.scope.n_playlists_other'], '{n} playlists');
  assert.equal(en['member_groups.scope.summary'], 'Limited to {folders} and {playlists}');
  const mg = src('components/member-groups.js');
  assert.ok(mg.includes("folders: tn('member_groups.scope.n_folders', ") && mg.includes("playlists: tn('member_groups.scope.n_playlists', "));
});
