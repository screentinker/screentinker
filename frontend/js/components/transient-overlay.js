// The older ad-hoc dialogs (a fixed overlay appended to <body>, or the static #addDeviceModal) did
// not answer Escape and outlived the page that opened them: after Back or a hash link they sat on
// top of the next page. dismissable() gives one of them both behaviours, and route() in app.js calls
// closeTransientOverlays() before it draws the next page.
//
// New dialogs should use openDialog() from components/library/dialog.js instead, which also keeps
// focus inside and inerts the page behind it, and registers here so it closes on a route change too.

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
 * `close` may return false to stay open and registered (an openDialog opened for the page the
 * router is drawing now, see dialog.js).
 */
export function dismissable(el, close) {
  for (let i = open.length - 1; i >= 0; i--) if (open[i].el === el) open.splice(i, 1);
  open.push({ el, close });
}

/*
 * Most dialogs never registered here and stayed on top of the next page after Back. Each one put on
 * <body> is remembered with the page it was opened on; a page change takes away those of another page.
 * One opened for the page the router is about to draw (the address is already the new one) stays.
 */
const openedAt = new WeakMap();
const unregistered = new Set();
const coversPage = (n) => n.matches('.modal-overlay') || !!n.querySelector(':scope > .modal-overlay')
  || (n.style.position === 'fixed' && ['top', 'right', 'bottom', 'left'].every((side) => n.style[side] === '0px'));
if (typeof MutationObserver === 'function' && typeof document !== 'undefined' && document.body) {
  new MutationObserver((changes) => {
    for (const c of changes) for (const n of c.addedNodes) if (n.nodeType === 1 && coversPage(n)) { openedAt.set(n, location.hash); unregistered.add(n); }
  }).observe(document.body, { childList: true });
}

/** Close every registered overlay that is still open (route change). */
export function closeTransientOverlays() {
  for (const el of [...unregistered]) {
    if (el.isConnected && (openedAt.get(el) === location.hash || open.some((o) => o.el === el))) continue;
    unregistered.delete(el);
    el.remove();
  }
  prune();
  const keep = [];
  for (const entry of open.splice(0)) {
    let r;
    try { r = entry.close(); } catch (_) { /* already gone */ }
    if (r === false && isOpen(entry)) keep.push(entry);
  }
  open.unshift(...keep);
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
