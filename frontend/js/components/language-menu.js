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
export function openLanguageDialog() {
  const current = getLanguage();
  const dlg = openDialog({
    title: t('settings.language'),
    size: 'sm',
    initialFocus: '#langMenuSelect',
    html: `<label for="langMenuSelect" style="display:block;font-size:13px;color:var(--text-secondary);margin-bottom:6px">${esc(t('lang_menu.label'))}</label>
      <select id="langMenuSelect" class="input" style="width:100%;background:var(--bg-input)">
        ${getAvailableLanguages().map((l) => `<option value="${esc(l.code)}" ${l.code === current ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}
      </select>`,
  });
  dlg.body.querySelector('#langMenuSelect').addEventListener('change', (e) => {
    setLanguage(e.target.value);
    saveAccountPref('language', getLanguage());
    dlg.close();
  });
  return dlg;
}
