/*
 * Dashboard language and theme that follow the ACCOUNT (users.language / users.theme via
 * /api/auth/me, server/lib/account-prefs.js), not just this browser.
 *
 * The browser keeps its own copy (localStorage rd_lang / st_theme) so the first paint is right
 * before /me answers; the account's value wins when it arrives. An account with nothing chosen
 * (null) leaves the browser's choice alone, which is how every account starts, so nobody's current
 * look changes on upgrade.
 *
 * Applying never saves and saving never applies through here, so the two cannot loop.
 */
import { api } from '../api.js';
import { getLanguage, setLanguage } from '../i18n.js';
import { currentTheme, setTheme } from './themes.js';

/*
 * A choice made in this browser that the account may not have yet. setLanguage() fires a hashchange,
 * which refreshes /me at once, BEFORE saveAccountPref's PUT lands: that /me still carried the old
 * value, and applying it switched the page straight back (seen as a language that flipped back a
 * moment after it was chosen). While a save is in flight, and for a short while after it settles
 * (a /me sent before the save can be answered after it), the local choice is not overruled.
 */
const LOCAL_GRACE_MS = 5000;
const localChoice = {};
function overruled(field, serverValue) {
  const c = localChoice[field];
  if (!c || serverValue === c.value) return false;
  return c.pending || Date.now() - c.settledAt < LOCAL_GRACE_MS;
}

/** Apply the account's saved choices, if any. Called with a fresh /me. */
export function applyAccountPrefs(user) {
  if (!user || typeof user !== 'object') return;
  try {
    if (typeof user.theme === 'string' && user.theme && user.theme !== currentTheme() && !overruled('theme', user.theme)) setTheme(user.theme);
  } catch { /* an unknown theme is ignored by setTheme */ }
  try {
    if (typeof user.language === 'string' && user.language && user.language !== getLanguage() && !overruled('language', user.language)) setLanguage(user.language);
  } catch { /* an unknown language is ignored by setLanguage */ }
}

/**
 * Remember a choice on the account as well as in this browser. Signed out (the login page), it
 * stays a browser choice. A failed save is not an error to show: the browser still has it, and the
 * next choice saves again.
 */
export function saveAccountPref(field, value) {
  if (field !== 'language' && field !== 'theme') return;
  let token = null;
  try { token = localStorage.getItem('token'); } catch { /* storage blocked */ }
  if (!token) return;
  try {
    const cached = JSON.parse(localStorage.getItem('user') || 'null');
    if (cached && typeof cached === 'object') localStorage.setItem('user', JSON.stringify({ ...cached, [field]: value }));
  } catch { /* no cached account */ }
  const before = localChoice[field];
  /*
   * Each choice is sent at once, so closing the tab does not lose it. Two quick ones (German, then
   * back to English) can arrive in the wrong order, though, and the account would keep the older one
   * for good. So when saves overlapped, the newest choice is sent once more after all have settled.
   */
  const choice = { value, pending: true, settledAt: 0, open: before && before.pending ? before.open : { n: 0, overlapped: false } };
  localChoice[field] = choice;
  if (choice.open.n > 0) choice.open.overlapped = true;
  send(field, choice);
}

function send(field, choice) {
  const { open } = choice;
  open.n += 1;
  const settle = () => {
    open.n -= 1;
    if (open.n > 0) return;
    const newest = localChoice[field];
    if (open.overlapped) { open.overlapped = false; send(field, newest); return; }
    newest.pending = false;
    newest.settledAt = Date.now();
  };
  api.saveMyPrefs({ [field]: choice.value }).then(settle, settle);
}
