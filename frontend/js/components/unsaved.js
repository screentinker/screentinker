// Editors with a Save button lost everything on Back or a menu click, without a word. An editor says here
// how to tell whether it holds unsaved changes; the router asks before it leaves the page.
import { confirmDialog } from './library/dialog.js';
import { t } from '../i18n.js';

let guard = null;   // { hash, isDirty }

/** `isDirty()` is asked when the page is left. Dropped on leaving; a page drawn again replaces it. */
export function guardUnsaved(isDirty) { guard = { hash: location.hash, isDirty }; }
export function clearUnsavedGuard() { guard = null; }

const dirty = () => { try { return !!(guard && guard.isDirty()); } catch { return false; } };

/** For the router, before it draws another page. True: it stays here, and the person is being asked. */
export function holdForUnsaved() {
  if (!guard || location.hash === guard.hash) return false;
  if (!dirty()) { guard = null; return false; }
  const target = location.hash, here = guard;
  history.replaceState(null, '', here.hash);
  confirmDialog({ message: t('slides.editor.leave_confirm'), danger: true }).then((leave) => {
    if (!leave || guard !== here) return;
    guard = null;
    location.hash = target;
  });
  return true;
}

window.addEventListener('beforeunload', (e) => { if (dirty()) { e.preventDefault(); e.returnValue = ''; } });
