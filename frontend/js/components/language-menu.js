import { t, getLanguage, setLanguage, getAvailableLanguages } from '../i18n.js';
import { esc } from '../utils.js';
import { openDialog } from './library/dialog.js';
import { saveAccountPref } from '../lib/account-prefs.js';

/*
 * QA pass 3 (journey-f3): the language picker, one click from anywhere (the globe button next to
 * Sign out in the sidebar). It used to be only on Settings, about 13,000 px down the page, so a
 * German speaker had to scroll through everything in English to find it. Same effect as the
 * Settings select: setLanguage re-renders the page, and the choice is saved on the account.
 */

/** Switch the dashboard to `lang` and save it on the account. False when it already was. */
export function applyLanguage(lang) {
  if (!lang || lang === getLanguage()) return false;
  setLanguage(lang);
  saveAccountPref('language', getLanguage());
  return true;
}

/*
 * Give focus back to the element with this id once the page has been drawn again. setLanguage
 * redraws the page (more than once on some pages), so the element is a new one each time: for a few
 * seconds, each new copy gets focus while focus is lost (on the body, or on a removed or old copy),
 * never away from something else the user is on.
 * Call it before the switch, while the old element is still there.
 */
export function refocusAfterRedraw(id, ms = 3000) {
  let last = document.getElementById(id);
  const until = Date.now() + ms;
  const tick = () => {
    const el = document.getElementById(id);
    const a = document.activeElement;
    const lost = !a || a === document.body || !a.isConnected || a === last;
    if (el && el !== last && el.offsetParent !== null && lost) { el.focus(); last = el; }
    if (Date.now() < until) setTimeout(tick, 50);
  };
  setTimeout(tick, 0);
}

const NAV_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);

/*
 * QA pass 4 (ui4-5): a language select applies on an explicit choice only. Chrome changes a closed
 * select's value on every arrow key and fires `change`, and applying that re-rendered the whole
 * dashboard on the first arrow (the dialog closed, focus went to the body), so a keyboard user
 * could not get past the next language. Now:
 *   - a pick with the mouse (or any change not made by the keyboard) applies at once, one step;
 *   - arrow keys and type-ahead only move the selection; Enter applies it, and so does leaving the
 *     select when `applyOnBlur` is set (Settings). The dialog has an Apply button instead.
 * `apply(value)` does the switch.
 */
export function bindLanguagePicker(select, apply, { applyOnBlur = false } = {}) {
  let byKeyboard = false;
  let spent = false;   // the page redraws after a switch; this select is on its way out
  const commit = () => {
    byKeyboard = false;
    if (spent || select.value === getLanguage()) return;
    spent = true;
    apply(select.value);
  };
  select.addEventListener('pointerdown', () => { byKeyboard = false; });
  select.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commit(); return; }
    if (NAV_KEYS.has(e.key) || (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey)) byKeyboard = true;
  });
  select.addEventListener('change', () => { if (!byKeyboard) commit(); });
  // Not when the select is being taken away (a redraw that is still running): that is no choice.
  if (applyOnBlur) select.addEventListener('blur', () => { if (byKeyboard && select.isConnected) commit(); });
}

/*
 * The globe button that opens the dialog. Simple view has no sidebar, so its top bar (and the bar
 * on its other pages) carries the same button with its own id (QA pass 5, journey f3): a new
 * account starts in Simple and must find the language without switching to Advanced first.
 */
const GLOBE_SVG = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
        <circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15 15 0 0 1 0 20a15 15 0 0 1 0-20z"/>
      </svg>`;
export function languageButtonHtml(id) {
  return `<button id="${esc(id)}" type="button" class="btn-icon" title="${esc(t('settings.language'))}" aria-label="${esc(t('settings.language'))}" style="flex-shrink:0">${GLOBE_SVG}</button>`;
}

/** The same button as an element, for a bar built with the DOM. */
export function languageButtonEl(id) {
  const b = document.createElement('button');
  b.id = id;
  b.type = 'button';
  b.className = 'btn-icon';
  b.title = t('settings.language');
  b.setAttribute('aria-label', t('settings.language'));
  b.style.flexShrink = '0';
  b.innerHTML = GLOBE_SVG;
  return b;
}

export function openLanguageDialog({ returnFocusTo = 'langMenuBtn' } = {}) {
  const current = getLanguage();
  const dlg = openDialog({
    title: t('settings.language'),
    size: 'sm',
    initialFocus: '#langMenuSelect',
    html: `<label for="langMenuSelect" style="display:block;font-size:13px;color:var(--text-secondary);margin-bottom:6px">${esc(t('lang_menu.label'))}</label>
      <select id="langMenuSelect" class="input" style="width:100%;background:var(--bg-input)">
        ${getAvailableLanguages().map((l) => `<option value="${esc(l.code)}" ${l.code === current ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}
      </select>
      <div class="lib-dialog-actions">
        <button type="button" class="btn btn-secondary" data-lang-cancel>${esc(t('common.cancel'))}</button>
        <button type="button" class="btn btn-primary" data-lang-apply>${esc(t('lang_menu.apply'))}</button>
      </div>`,
  });
  const select = dlg.body.querySelector('#langMenuSelect');
  const apply = (lang) => {
    // setLanguage redraws the sidebar, so the button that opened the dialog is a new one.
    refocusAfterRedraw(returnFocusTo);
    dlg.close();
    applyLanguage(lang);
  };
  bindLanguagePicker(select, apply);
  dlg.body.querySelector('[data-lang-apply]').addEventListener('click', () => {
    if (select.value === getLanguage()) dlg.close(); else apply(select.value);
  });
  dlg.body.querySelector('[data-lang-cancel]').addEventListener('click', () => dlg.close());
  return dlg;
}
