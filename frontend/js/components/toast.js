/*
 * ⚠️ Messages are ESCAPED. This builds innerHTML, and callers pass server error strings straight
 * in — including ones that reflect user input verbatim, such as the OIDC issuer in
 * `not a URL: <value>`. A review typed `<img src=x onerror=alert(1)>` as an issuer and got script
 * execution in the admin's own session. A toast is a place text goes, never markup.
 */
function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/*
 * `once`: a toast that must not stack. While it is on screen, the same text again (from it or from any
 * caller) shows nothing new. Used for the view-only refusal (components/readonly-banner.js), which
 * the api layer toasts itself and many callers toast again as err.message.
 */
export function showToast(message, type = 'info', duration = 4000, { once = false } = {}) {
  const container = document.getElementById('toastContainer');
  const text = String(message == null ? '' : message);
  for (const el of container.querySelectorAll('.toast[data-once]')) {
    if (el.dataset.once === text) return el;
  }
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  if (once) toast.dataset.once = text;
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
  toast.setAttribute('aria-live', type === 'error' ? 'assertive' : 'polite');
  toast.innerHTML = `
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      ${type === 'success' ? '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>' :
        type === 'error' ? '<circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>' :
        '<circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/>'}
    </svg>
    <span>${esc(message)}</span>
  `;
  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(100%)';
    toast.style.transition = 'all 0.3s ease';
    setTimeout(() => toast.remove(), 300);
  }, duration);
  return toast;
}
