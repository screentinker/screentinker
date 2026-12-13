// The older ad-hoc dialogs (a fixed overlay appended to <body>, or the static #addDeviceModal) did
// not answer Escape and outlived the page that opened them: after Back or a hash link they sat on
// top of the next page. dismissable() gives one of them both behaviours, and route() in app.js calls
// closeTransientOverlays() before it draws the next page.
//
// New dialogs should use openDialog() from components/library/dialog.js instead, which also keeps
// focus inside and inerts the page behind it.

const open = [];

function isOpen(entry) {
  const el = entry.el;
  return el.isConnected && el.style.display !== 'none' && !el.hidden;
}

function prune() {
  for (let i = open.length - 1; i >= 0; i--) if (!isOpen(open[i])) open.splice(i, 1);
}

/**
 * Register an open overlay. `close` hides or removes it (the dialog's own Cancel path). Calling it
 * again for the same element replaces the earlier registration (a static modal opened twice).
 */
export function dismissable(el, close) {
  for (let i = open.length - 1; i >= 0; i--) if (open[i].el === el) open.splice(i, 1);
  open.push({ el, close });
}

/** Close every registered overlay that is still open (route change). */
export function closeTransientOverlays() {
  prune();
  for (const entry of open.splice(0)) {
    try { entry.close(); } catch (_) { /* already gone */ }
  }
}

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  prune();
  if (!open.length) return;
  // A confirm (openDialog) opened from the overlay answers Escape itself; leave the overlay be.
  if (document.querySelector('.lib-dialog-backdrop')) return;
  const top = open.pop();
  e.preventDefault();
  try { top.close(); } catch (_) { /* already gone */ }
});
