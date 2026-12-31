/*
 * #1192 scoped roles, the dashboard half (docs/scoped-roles.md). A member group can limit a person to
 * some content folders, playlists and slide decks; /me then carries `scope` ({ content_folders, playlists, slide_decks }, null
 * for everyone else). The server refuses everything outside the scope whatever the dashboard does;
 * this file only keeps the dashboard from OFFERING what is always refused to a limited person, so they
 * do not meet a refusal for a button they were shown. Read from /me, never from errors.
 *
 * What a limited person can do: content in their folders (upload, remote URL, YouTube, live stream,
 * hold, edit, delete), the items of their playlists (add content, reorder, edit, publish), the slides
 * of their decks (edit, publish), and the reviews and history of all three, and choosing which of their playlists plays on
 * their screens (views/my-screens.js). What
 * they cannot: create or delete playlists or decks, change a playlist's layout, smart rules, lock or screens,
 * add widgets, slides, kiosk pages, nested playlists, layout items or slots, and every other area
 * (screens, schedules, slides, widgets, requests, imports from other systems, cameras, Canva, stock,
 * document folders).
 */

/** Is this person limited to some folders and playlists in the active workspace? */
export function isScopeLimited(user) {
  return !!(user && user.scope && typeof user.scope === 'object');
}

/** Limited, with screens granted: the Screens page is the small one (views/my-screens.js). */
export function hasMyScreens(user) {
  return isScopeLimited(user) && Array.isArray(user.scope.screens) && user.scope.screens.length > 0;
}

/** isScopeLimited for the signed-in account as cached by app.js (localStorage 'user'). Never throws. */
export function isScopeLimitedNow() {
  try { return isScopeLimited(JSON.parse(localStorage.getItem('user') || 'null')); } catch { return false; }
}

/*
 * Controls of the Advanced view that a limited person is always refused, by element id. Hidden with
 * a stylesheet keyed on a class of <html> (applyScopeClass), so a control rendered later, or again,
 * is hidden too, and the code that wires its handler still finds it.
 */
export const SCOPE_REFUSED_IDS = Object.freeze([
  'createPlaylistBtn',      // playlists list: + New Playlist
  'deletePlaylistBtn',      // playlist: Delete Playlist
  'addLayoutItemBtn',       // playlist: Add layout (a layout item)
  'playlistLayoutRow',      // playlist: the Layout select (each screen's own layout, or one)
  'adminLockBtn',           // playlist: lock to admins (admins only anyway)
  'editRulesBtn',           // smart playlist: edit rules
  'addSlotBtn',             // corporate: add slot
  'newDeck',                // slides: + New deck
  'aiBar',                  // slides: the AI bar and uploading a font
  'pUpFont',
]);
// Controls with no id: Restore in the history window (components/history-modal.js). They read the
// history of their own items, but an old version can hold things outside their scope.
export const SCOPE_REFUSED_SELECTORS = Object.freeze([
  '.history-row [data-restore]',
  '[data-deck-row] [data-dup]',      // slides: duplicate and delete a deck
  '[data-deck-row] [data-del]',
  '.page-header a[href^="#/signs"]',  // slides: make a sign, starter set, translations
  '.page-header a[href="#/ai-setup"]',
  '.page-header a[href="#/translate"]',
]);
export const SCOPE_CLASS = 'st-scope-limited';
export function scopeStylesheet() {
  const sel = SCOPE_REFUSED_IDS.map((id) => `#${id}`).concat(SCOPE_REFUSED_SELECTORS);
  return sel.map((s) => `html.${SCOPE_CLASS} ${s}`).join(',\n') + ' { display: none !important; }';
}

/** Mark the document for a limited person (and unmark it for anyone else). Safe to call again. */
export function applyScopeClass(doc, user) {
  if (!doc || !doc.documentElement) return;
  const on = isScopeLimited(user);
  doc.documentElement.classList.toggle(SCOPE_CLASS, on);
  if (on && !doc.getElementById('stScopeLimitsStyle')) {
    const style = doc.createElement('style');
    style.id = 'stScopeLimitsStyle';
    style.textContent = scopeStylesheet();
    (doc.head || doc.documentElement).appendChild(style);
  }
}

/* Add content dialog sources (components/library/add-content.js) whose routers a limited person is refused. */
const REFUSED_SOURCES = new Set(['onvif', 'hdmi', 'migrate', 'doc', 'stock', 'canva']);
export function addSourceAllowed(user, key) {
  return !isScopeLimited(user) || !REFUSED_SOURCES.has(key);
}

/* The playlist content picker's tabs (components/content-picker.js): content only. */
export function pickerTabAllowed(user, tab) {
  return !isScopeLimited(user) || tab === 'content';
}

/*
 * Addresses a limited person is always refused, in the Advanced and the Simple view: adding a screen,
 * changing what a screen shows (it assigns playlists), and the Simple tasks of refused areas. Their
 * links are taken out (hidden-pages.js pruneHiddenLinks) and the router sends them home.
 */
const REFUSED_ADDRESSES = ['#/add-screen', '#/simple/change', '#/simple/share', '#/simple/sign', '#/simple/ai-setup',
  '#/simple/brand', '#/simple/news', '#/simple/requests', '#/simple/import', '#/simple/team', '#/migrate',
  '#/signs', '#/ai-setup', '#/translate', '#/device'];
export function scopeRefusesAddress(user, hash) {
  if (!isScopeLimited(user)) return false;
  const h = String(hash || '');
  return REFUSED_ADDRESSES.some((base) => h === base || h.startsWith(base + '/') || h.startsWith(base + '?'));
}

/* The "Get your first screen live" checklist: its steps add a screen and send it content. */
export function onboardingAllowed(user) {
  return !isScopeLimited(user);
}
