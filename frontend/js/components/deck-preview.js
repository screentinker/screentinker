import { esc } from '../utils.js';
import { t } from '../i18n.js';

/**
 * A deck in the real player, in a window over the editor. `id` is the preview session (POST /slide-decks/:id/preview-session), `aspect` like "16:9".
 * The player is told to step by a message, and says where it is (server/player/index.html, #239), as in the playlist preview.
 */
export function openDeckPreview({ id, name, aspect }) {
  const url = `/player?preview=1&deck_preview=${encodeURIComponent(id)}`;
  const [w, h] = String(aspect || '16:9').split(':').map(Number), ratio = w > 0 && h > 0 ? w / h : 16 / 9;
  const overlay = document.createElement('div');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', t('widget.preview'));
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.85);display:flex;align-items:center;justify-content:center;z-index:10000;padding:16px';
  overlay.innerHTML = `
    <div style="background:var(--bg-card);border-radius:8px;display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--border);max-width:95vw;max-height:94vh">
      <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 16px;border-bottom:1px solid var(--border);gap:12px;flex-wrap:wrap">
        <strong style="color:var(--text-primary)">${esc(t('widget.preview'))} — ${esc(name)}</strong>
        <div style="display:flex;gap:8px">
          <a class="btn btn-secondary btn-sm" data-tab target="_blank" rel="noopener">${esc(t('slides.editor.preview_new_tab'))}</a>
          <button class="btn btn-secondary btn-sm" data-close>${esc(t('widget.close'))}</button>
        </div>
      </div>
      <div style="padding:12px;display:flex;justify-content:center;background:#000">
        <iframe data-frame title="${esc(t('widget.preview'))}" allow="autoplay" style="border:0;background:#000;width:min(90vw, calc(72vh * ${ratio}));aspect-ratio:${ratio}"></iframe>
      </div>
      <div style="display:flex;justify-content:center;align-items:center;gap:12px;padding:10px 16px;border-top:1px solid var(--border)">
        <button class="btn btn-secondary btn-sm" data-prev disabled>&#8249; ${esc(t('playlist.preview_prev'))}</button>
        <span data-pos aria-live="polite" style="color:var(--text-muted);font-size:13px;min-width:110px;text-align:center">&nbsp;</span>
        <button class="btn btn-secondary btn-sm" data-next disabled>${esc(t('playlist.preview_next'))} &#8250;</button>
      </div>
    </div>`;
  const $ = (n) => overlay.querySelector(`[data-${n}]`), frame = $('frame'), back = document.activeElement;
  const send = (action) => { if (frame.contentWindow) frame.contentWindow.postMessage({ source: 'screentinker-preview', action }, window.location.origin); };
  const onMessage = (ev) => {
    const d = ev.data;
    if (ev.origin !== window.location.origin || ev.source !== frame.contentWindow || !d || d.source !== 'screentinker-player' || d.type !== 'preview:state') return;
    $('prev').disabled = $('next').disabled = !d.total;
    $('pos').textContent = d.total ? t('playlist.preview_position', { current: (d.index >= 0 ? d.index : 0) + 1, total: d.total }) : '';
  };
  const close = () => {
    overlay.remove();
    window.removeEventListener('message', onMessage);
    window.removeEventListener('hashchange', close);
    document.removeEventListener('keydown', onKey, true);
    if (back && back.focus) back.focus();
  };
  // First in line, and stopped here: the editor behind this window has its own keys (Delete, the arrows, undo).
  function onKey(ev) {
    ev.stopPropagation();
    if (ev.key === 'Escape') close();
    else if (ev.key === 'ArrowRight') send('next');
    else if (ev.key === 'ArrowLeft') send('prev');
  }
  frame.addEventListener('load', () => send('sync'));
  // security-ok(url-sink): a fixed page of this server; the id is encoded.
  frame.src = url;
  // security-ok(url-sink): the same address.
  $('tab').href = url;
  $('prev').onclick = () => send('prev');
  $('next').onclick = () => send('next');
  $('close').onclick = close;
  overlay.onclick = (e) => { if (e.target === overlay) close(); };
  window.addEventListener('message', onMessage);
  window.addEventListener('hashchange', close);
  document.addEventListener('keydown', onKey, true);
  document.body.appendChild(overlay);
  $('close').focus();
}
