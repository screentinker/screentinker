import { t } from '../i18n.js';
import { showToast } from './toast.js';
import { readonlyPageForAddress } from '../lib/hidden-pages.js';

/*
 * #1153 view-only areas (docs/member-groups.md). Two small things, nothing more: the server refuses
 * the writes (403, code area_read_only), and this only tells the person why.
 *
 *   - A banner above the page (#app) on a page their group made view only. It has no close button:
 *     the rule holds for as long as they are on the page. app.js calls syncReadonlyBanner on every
 *     route and after /me.
 *   - A toast when a write was refused that way. api.js already turns the error's message into the
 *     translated sentence and fires 'st:area-read-only'; the toast is shown once, so a caller that
 *     also toasts err.message does not stack a second copy (toast.js `once`).
 */

export function syncReadonlyBanner(user, hash, { simple = false } = {}) {
  const page = readonlyPageForAddress(user, hash, { simple });
  let bar = document.getElementById('readonlyBanner');
  if (!page) { if (bar) bar.remove(); return; }
  const app = document.getElementById('app');
  if (!app || !app.parentNode) return;
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'readonlyBanner';
    bar.className = 'readonly-banner';
    bar.setAttribute('role', 'status');
    app.parentNode.insertBefore(bar, app);
  }
  bar.dataset.page = page;
  bar.textContent = t('member_groups.readonly_banner');
}

let installed = false;
export function installReadonlyToast() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('st:area-read-only', (e) => {
    const msg = e && e.detail && typeof e.detail.message === 'string' && e.detail.message ? e.detail.message : t('api.err.area_read_only');
    showToast(msg, 'error', 5000, { once: true });
  });
}
