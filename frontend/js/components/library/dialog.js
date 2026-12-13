// A modal dialog that behaves like one: labelled by its title, focus kept inside (Tab and Shift+Tab
// wrap), Escape and the backdrop ask to close, everything behind it is `inert` (not clickable, not
// focusable, not read out), and focus goes back to whatever opened it.
//
// The app's older modals (.modal-overlay) do none of this, so a keyboard user tabbed straight out of
// them into the page underneath. This is used by the Content Library; it can be adopted elsewhere.
//
// `onRequestClose(reason)` may return false (or a Promise of false) to refuse — the Add content
// modal uses it to warn before throwing away typed input. A nested dialog (a confirm on top of a
// modal) inerts the first one too, and gives it back when it closes.
//
// QA pass 4 (ui4-1): a dialog belongs to the page that opened it. After Back or a hash link the
// router closes it (transient-overlay.js), as a cancel: a confirm resolves false and a prompt null,
// so the caller does nothing to a page the user has left. onRequestClose gets reason 'route' and
// cannot refuse it (it must not open another dialog on the next page either).

import { esc } from '../../utils.js';
import { t } from '../../i18n.js';
import { dismissable } from '../transient-overlay.js';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), audio[controls], video[controls], summary';
// Left alone by `inert`: toasts must still be announced, and the upload queue keeps reporting.
const KEEP_LIVE = new Set(['toastContainer']);

let seq = 0;

export function focusables(root) {
  return [...root.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
}

export function openDialog({ title, html = '', className = '', size = 'md', onRequestClose = null, initialFocus = null, returnFocus = null } = {}) {
  const id = `libdlg${++seq}`;
  const opener = returnFocus || document.activeElement;
  const backdrop = document.createElement('div');
  backdrop.className = 'lib-dialog-backdrop';
  backdrop.innerHTML = `
    <div class="lib-dialog lib-dialog-${size} ${className}" role="dialog" aria-modal="true" aria-labelledby="${id}-title">
      <div class="lib-dialog-head">
        <h2 class="lib-dialog-title" id="${id}-title">${esc(title || '')}</h2>
        <button type="button" class="lib-icon-btn" data-dialog-close aria-label="${esc(t('common.close'))}">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>
      <div class="lib-dialog-body">${html}</div>
    </div>`;
  const dialog = backdrop.firstElementChild;

  // Inert every sibling of the backdrop that is not already inert, and remember which ones.
  const inerted = [];
  for (const el of document.body.children) {
    if (el === backdrop || KEEP_LIVE.has(el.id) || el.inert || el.tagName === 'SCRIPT') continue;
    el.inert = true;
    inerted.push(el);
  }
  // Above whatever is open: some older overlays sit at z-index 10000 and more, and a dialog opened
  // from one (a confirm inside an editor) must not land behind it while that overlay is inert.
  let topZ = 0;
  for (const el of document.body.children) {
    const z = parseInt(getComputedStyle(el).zIndex, 10);
    if (Number.isFinite(z) && z > topZ) topZ = z;
  }
  if (topZ >= 1100) backdrop.style.zIndex = String(topZ + 1);
  document.body.appendChild(backdrop);
  // The page this dialog was opened for. route() also runs for a redraw of the same page (a language
  // change), and a dialog opened just after `location.hash = ...` already belongs to the new page.
  const openedAt = location.hash;

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey, true);
    backdrop.remove();
    for (const el of inerted) el.inert = false;
    if (opener && document.contains(opener) && typeof opener.focus === 'function') opener.focus();
  }
  async function requestClose(reason) {
    if (closed) return;
    if (onRequestClose) {
      const ok = await onRequestClose(reason);
      if (ok === false) return;
    }
    close();
  }
  function closeForRoute() {
    if (closed) return true;
    if (location.hash === openedAt) return false;
    if (onRequestClose) { try { onRequestClose('route'); } catch (_) { /* closing anyway */ } }
    close();
    return true;
  }
  dismissable(backdrop, closeForRoute);
  function onKey(e) {
    // Only the topmost dialog answers.
    const top = [...document.querySelectorAll('.lib-dialog-backdrop')].pop();
    if (top !== backdrop) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); requestClose('escape'); return; }
    if (e.key !== 'Tab') return;
    const list = focusables(dialog);
    if (!list.length) { e.preventDefault(); dialog.focus(); return; }
    const first = list[0], last = list[list.length - 1];
    if (e.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
  }
  document.addEventListener('keydown', onKey, true);
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) requestClose('backdrop'); });
  dialog.querySelector('[data-dialog-close]').addEventListener('click', () => requestClose('button'));
  dialog.tabIndex = -1;

  const focusFirst = () => {
    const want = initialFocus ? dialog.querySelector(initialFocus) : null;
    (want || focusables(dialog.querySelector('.lib-dialog-body'))[0] || dialog).focus();
  };
  setTimeout(focusFirst, 0);

  return {
    root: dialog,
    body: dialog.querySelector('.lib-dialog-body'),
    titleEl: dialog.querySelector('.lib-dialog-title'),
    setTitle(text) { dialog.querySelector('.lib-dialog-title').textContent = text; },
    focusFirst,
    close,
    requestClose,
    get closed() { return closed; },
  };
}

/**
 * A confirm that is a real dialog. Resolves true on confirm, false on cancel, Escape or backdrop.
 * `bodyHtml` is trusted markup built by the caller with esc() around every value. `message` is plain
 * text (escaped here, line breaks kept), for callers moving off window.confirm(msg).
 */
export function confirmDialog({ title, bodyHtml = '', message = '', confirmLabel, cancelLabel, danger = false } = {}) {
  return new Promise((resolve) => {
    let answer = false;
    const d = openDialog({
      title: title || t('dialog.confirm_title'),
      size: 'sm',
      html: `<div class="lib-confirm-text">${bodyHtml}${messageHtml(message)}</div>
        <div class="lib-dialog-actions">
          <button type="button" class="btn btn-secondary" data-no>${esc(cancelLabel || t('common.cancel'))}</button>
          <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-yes>${esc(confirmLabel || t('library.confirm'))}</button>
        </div>`,
      initialFocus: '[data-no]',
      onRequestClose: () => { resolve(answer); return true; },
    });
    d.root.querySelector('[data-no]').addEventListener('click', () => d.requestClose('cancel'));
    d.root.querySelector('[data-yes]').addEventListener('click', () => { answer = true; d.requestClose('confirm'); });
  });
}

function messageHtml(message) {
  return message ? `<p class="lib-dialog-message">${esc(String(message))}</p>` : '';
}

/**
 * A text prompt that is a real dialog (the replacement for window.prompt). Resolves to the typed
 * string (not trimmed, so callers keep their own rules) on OK or Enter, and to null on cancel,
 * Escape or backdrop, like window.prompt. Without a `title` the label is the dialog's title and
 * labels the input. `validate(value)` may return an error message to show instead of closing.
 * `readOnly` shows a value to copy (the clipboard fallback).
 */
export function promptDialog({ title, label = '', value = '', placeholder = '', confirmLabel, cancelLabel, validate = null, message = '', readOnly = false, multiline = false } = {}) {
  return new Promise((resolve) => {
    let answer = null;
    const fid = `libprompt${++seq}`;
    // A long or multi-line question (a numbered list to pick from) does not fit in a heading: it
    // goes above the field under a generic title.
    const longLabel = !title && (String(label).length > 80 || String(label).includes('\n'));
    if (longLabel) title = t('dialog.prompt_title');
    const visibleLabel = title && label;
    const field = multiline || /\n/.test(String(value ?? ''))
      ? `<textarea class="input" id="${fid}" rows="4" ${readOnly ? 'readonly' : ''}></textarea>`
      : `<input type="text" class="input" id="${fid}" autocomplete="off" ${readOnly ? 'readonly' : ''}>`;
    const d = openDialog({
      title: title || label || t('dialog.confirm_title'),
      size: 'sm',
      html: `${messageHtml(message)}
        <form class="lib-field" data-prompt novalidate>
          ${visibleLabel ? `<label for="${fid}" class="lib-dialog-message">${esc(label)}</label>` : ''}
          ${field}
          <div class="lib-field-err" id="${fid}-err" role="alert"></div>
          <div class="lib-dialog-actions">
            ${readOnly ? '' : `<button type="button" class="btn btn-secondary" data-no>${esc(cancelLabel || t('common.cancel'))}</button>`}
            <button type="submit" class="btn btn-primary" data-yes>${esc(confirmLabel || t('common.ok'))}</button>
          </div>
        </form>`,
      initialFocus: `#${fid}`,
      onRequestClose: () => { resolve(answer); return true; },
    });
    const input = d.root.querySelector(`#${fid}`);
    const err = d.root.querySelector(`#${fid}-err`);
    // Set as properties, so the value and placeholder never go through markup.
    input.value = value == null ? '' : String(value);
    if (placeholder) input.placeholder = String(placeholder);
    if (!visibleLabel) input.setAttribute('aria-labelledby', d.titleEl.id);
    input.setAttribute('aria-describedby', err.id);
    setTimeout(() => { if (document.activeElement === input) input.select(); }, 0);
    d.root.querySelector('[data-no]')?.addEventListener('click', () => d.requestClose('cancel'));
    d.root.querySelector('[data-prompt]').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (readOnly) { d.requestClose('confirm'); return; }
      const v = input.value;
      const problem = validate ? await validate(v) : null;
      if (problem) {
        err.textContent = String(problem);
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        return;
      }
      answer = v;
      d.requestClose('confirm');
    });
    // Enter in a textarea makes a new line; Ctrl/Cmd+Enter submits.
    if (input.tagName === 'TEXTAREA') {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); d.root.querySelector('[data-prompt]').requestSubmit(); }
      });
    }
  });
}

/**
 * A message with one OK button (the replacement for window.alert). Resolves when it closes.
 * `bodyHtml` is trusted markup (esc() every value); `message` is plain text.
 */
export function alertDialog({ title, bodyHtml = '', message = '', okLabel } = {}) {
  return new Promise((resolve) => {
    const d = openDialog({
      title: title || t('dialog.notice_title'),
      size: 'sm',
      html: `<div class="lib-confirm-text">${bodyHtml}${messageHtml(message)}</div>
        <div class="lib-dialog-actions">
          <button type="button" class="btn btn-primary" data-yes>${esc(okLabel || t('common.ok'))}</button>
        </div>`,
      initialFocus: '[data-yes]',
      onRequestClose: () => { resolve(); return true; },
    });
    d.root.querySelector('[data-yes]').addEventListener('click', () => d.requestClose('confirm'));
  });
}
