'use strict';

/*
 * QA pass 5 (fresh eyes), dashboard items that need no server:
 *
 *   fresh-9  The delete dialog for one file in use read "1 of them are in use." The impact line is
 *            now pluralised with tn() (_one/_other in every locale), and a single file reads
 *            "It is in use."
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const FE = path.join(__dirname, '..', '..', 'frontend', 'js');
const load = (p) => import(pathToFileURL(path.join(FE, p)).href);
const read = (p) => fs.readFileSync(path.join(FE, p), 'utf8');
const LOCALES = fs.readdirSync(path.join(FE, 'i18n')).filter((f) => f.endsWith('.js')).map((f) => f.replace(/\.js$/, ''));

function fakeBrowser() {
  const store = new Map([['rd_lang', 'en']]);
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  if (!globalThis.navigator) globalThis.navigator = { language: 'en-US', languages: ['en-US'] };
  globalThis.window = globalThis.window || { localStorage: globalThis.localStorage, navigator: globalThis.navigator };
}

test('fresh-9: the delete impact line is pluralised, and a single file reads "It is in use"', async () => {
  fakeBrowser();
  const { t, tn } = await load('i18n.js');
  assert.match(tn('library.delete.impact', 1, { count: 1 }), /^1 of them is in use\. Deleting takes it out/);
  assert.match(tn('library.delete.impact', 3, { count: 3 }), /^3 of them are in use\. Deleting takes them out/);
  assert.match(t('library.delete.impact_single'), /^It is in use\./);
  for (const l of LOCALES) {
    const d = (await load(`i18n/${l}.js`)).default;
    for (const k of ['library.delete.impact_one', 'library.delete.impact_other', 'library.delete.impact_single']) assert.ok(k in d, `${l}: ${k}`);
    assert.ok(!('library.delete.impact' in d), `${l}: the unpluralised key is gone`);
  }
  const src = read('views/content-library.js');
  assert.ok(src.includes("tn('library.delete.impact', used.length"), 'the dialog uses tn()');
  assert.ok(!src.includes("t('library.delete.impact',"), 'and no longer t() with a count');
});

test('fresh-7: a refused reorder re-reads the playlist on the arrow path as on the drag path', () => {
  const src = read('views/playlists.js');
  const fn = src.slice(src.indexOf('async function reorderFailed'), src.indexOf('async function reorderFailed') + 700);
  assert.ok(fn.includes('api.getPlaylist(currentPlaylistId)') && fn.includes('renderItems('), 'reorderFailed reloads');
  assert.ok(fn.includes("t('playlist.reorder_stale_reloaded')"), 'and says so for a stale list');
  const arrows = src.slice(src.indexOf("querySelectorAll('.item-move')"), src.indexOf('setupDragReorder(itemsEl)'));
  assert.ok(arrows.includes('reorderFailed(err)'), 'the arrow buttons use it');
  const drop = src.slice(src.indexOf("container.addEventListener('drop'"), src.indexOf('async function reorderFailed'));
  assert.ok(drop.includes('reorderFailed(err)'), 'the drop handler uses it');
});

test('pairing limit: the dashboard error names the wait, in the viewer language', async () => {
  const { requestError, setErrorTranslator } = await load('api.js');
  setErrorTranslator(null);
  const e = requestError(429, { error: 'x', code: 'PAIR_RATE_LIMITED', retry_after: 42 });
  assert.equal(e.message, 'Too many pairing attempts. Wait 42 seconds, then try again.');
  setErrorTranslator((k, v) => (k === 'api.err.pair_rate_limited' ? `wait ${v.seconds}` : k));
  assert.equal(requestError(429, { code: 'PAIR_RATE_LIMITED', retry_after: 7 }).message, 'wait 7');
  setErrorTranslator(null);
  assert.equal(requestError(429, { error: 'Too many requests, try again later' }).message, 'Too many requests, try again later', 'other 429s unchanged');
});

test('org-wide drill: the raise dialog offers every workspace to an organization admin, and the banner ends everywhere', () => {
  const src = read('components/emergency-now.js');
  assert.ok(src.includes('st.can_raise_org') && src.includes("id=\"emNowOrg\""), 'the organization choice, only when the server offers it');
  assert.ok(src.includes('organization: true'), 'raise and end send organization: true');
  assert.ok(src.includes('data-em-end-org') || src.includes('emEndOrg'), 'an End in all workspaces button');
  assert.ok(!/on(click|change)=/.test(src), 'no inline handlers (CSP)');
});
