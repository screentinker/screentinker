'use strict';

/*
 * #1153 view-only areas, the dashboard half (docs/member-groups.md "View only"):
 *   - frontend/js/lib/hidden-pages.js knows which page an address opens is view only (hidden wins);
 *   - frontend/js/api.js turns a 403 area_read_only into a translated message and fires one event,
 *     which components/readonly-banner.js turns into a single toast;
 *   - the group editor sends readonly_pages and offers the two presets.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const FRONT = path.join(__dirname, '..', '..', 'frontend', 'js');
let F;
const load = async () => (F = F || await import('../../frontend/js/lib/hidden-pages.js'));

test('a view-only page is found by its address, in both views; hidden wins', async () => {
  await load();
  const u = { hidden_pages: ['playlists'], readonly_pages: ['content', 'playlists', 'dashboard'] };
  assert.equal(F.readonlyPageForAddress(u, '#/content'), 'content');
  assert.equal(F.readonlyPageForAddress(u, '#/content?folder=x'), 'content');
  assert.equal(F.readonlyPageForAddress(u, '#/device/abc'), 'dashboard');
  assert.equal(F.readonlyPageForAddress(u, '#/'), 'dashboard');
  assert.equal(F.readonlyPageForAddress(u, '#/playlists'), null, 'hidden, not view only');
  assert.equal(F.isPageReadonly(u, 'playlists'), false);
  assert.equal(F.readonlyPageForAddress(u, '#/schedule'), null);
  // Simple view: a task counts as its owner page, the Simple home is never marked.
  assert.equal(F.readonlyPageForAddress(u, '#/simple/upload', { simple: true }), 'content');
  assert.equal(F.readonlyPageForAddress(u, '#/', { simple: true }), null);
  assert.equal(F.readonlyPageForAddress(u, '#/simple/change', { simple: true }), null, 'playlists is hidden');
  // No list (older server, signed out): nothing is view only.
  assert.equal(F.readonlyPageForAddress({ hidden_pages: [] }, '#/content'), null);
  assert.equal(F.readonlyPageForAddress(null, '#/content'), null);
});

const API = pathToFileURL(path.join(FRONT, 'api.js')).href;
async function loadApi(response, events) {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  globalThis.window = { location: { hash: '', reload() {} }, dispatchEvent: (e) => { events.push(e); return true; } };
  globalThis.fetch = async () => ({
    ok: response.status < 400, status: response.status, statusText: 'x',
    json: async () => response.body, text: async () => JSON.stringify(response.body),
  });
  return import(`${API}?t=${Math.random()}`);
}

test('a 403 area_read_only reads in the viewer language and fires one event', async () => {
  const events = [];
  const m = await loadApi({ status: 403, body: { error: 'This area is view-only for you.', code: 'area_read_only', area: 'content' } }, events);
  m.setErrorTranslator((key) => (key === 'api.err.area_read_only' ? 'Nur ansehen.' : key));
  await assert.rejects(m.api.post('/content/x', {}), (e) => {
    assert.equal(e.message, 'Nur ansehen.');
    assert.equal(e.status, 403);
    assert.equal(e.code, 'area_read_only');
    return true;
  });
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'st:area-read-only');
  assert.equal(events[0].detail.area, 'content');
  // Multipart writes go through the same error.
  events.length = 0;
  await assert.rejects(m.api.postForm('/content/upload', {}), (e) => e.code === 'area_read_only' && e.message === 'Nur ansehen.');
  assert.equal(events.length, 1);
  // Any other 403 is untouched.
  const other = [];
  const m2 = await loadApi({ status: 403, body: { error: 'Admins only.', code: 'forbidden' } }, other);
  await assert.rejects(m2.api.post('/x', {}), (e) => e.message === 'Admins only.');
  assert.equal(other.filter((e) => e.type === 'st:area-read-only').length, 0);
});

test('the editor sends readonly_pages and offers both presets; the banner and toast are wired', () => {
  const mg = fs.readFileSync(path.join(FRONT, 'components', 'member-groups.js'), 'utf8');
  assert.match(mg, /readonly_pages: readonly,/);
  assert.match(mg, /data-mg-preset="content_editor"/);
  assert.match(mg, /data-mg-preset="viewer"/);
  assert.match(mg, /CONTENT_EDITOR_PAGES = \{ dashboard: 'readonly', content: 'edit', playlists: 'edit', slides: 'edit' \}/);
  const app = fs.readFileSync(path.join(FRONT, 'app.js'), 'utf8');
  assert.match(app, /import \{ syncReadonlyBanner, installReadonlyToast \} from '\.\/components\/readonly-banner\.js'/);
  assert.match(app, /installReadonlyToast\(\);/);
  const banner = fs.readFileSync(path.join(FRONT, 'components', 'readonly-banner.js'), 'utf8');
  assert.match(banner, /'st:area-read-only'/);
  assert.match(banner, /once: true/);
  assert.doesNotMatch(banner, /innerHTML/);
});
