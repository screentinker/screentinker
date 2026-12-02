/*
 * #/plugins/<pluginId>/<pageId>: a plugin's dashboard page (#945), inside the dashboard shell.
 *
 * The page is a same-origin <iframe> at /plugins/<pluginId>/<entry>, so the plugin's markup and
 * scripts never enter this document and the dashboard's CSP stays as it is.
 *
 * ⚠️ THE FRAME IS NOT A SANDBOX, and there is deliberately no `sandbox` attribute. A same-origin
 * frame can reach window.parent and this origin's storage (the session token included). A sandbox
 * that kept allow-same-origin (which the page needs to call its own /api/plugins/<id> with the
 * session) would not change that, and one without it would break the page while protecting nothing
 * the plugin's server code could not already reach. A plugin page runs with the same trust as the
 * plugin's server code, which an operator already had to trust to install it. docs/plugins.md says so.
 *
 * Context goes to the frame by postMessage (lib/plugin-frame.js), checked for origin and source on
 * both sides. Four fields; never a token.
 */

import { t, getLanguage } from '../i18n.js';
import { getPluginPages } from '../components/plugin-nav.js';
import { isFrameHello, buildContext, contextMessage, framePath, parsePluginRoute } from '../lib/plugin-frame.js';

let teardown = null;
/*
 * Render generation. Bumped by every render() and cleanup(); a render that resumes after its await
 * with a different number is stale (A -> home -> A before the first list arrived) and does nothing,
 * so it can neither overwrite the page now showing nor leave listeners behind.
 */
let generation = 0;

function currentUser() {
  try { return JSON.parse(localStorage.getItem('user') || 'null'); } catch (_) { return null; }
}

function themeId() {
  return document.documentElement.getAttribute('data-theme') || 'graphite';
}

function unavailable(app) {
  app.textContent = '';
  const box = document.createElement('div');
  box.className = 'empty-state';
  box.style.cssText = 'padding:48px 24px;text-align:center';
  const h = document.createElement('h3');
  h.textContent = t('plugins.page.unavailable');
  const p = document.createElement('p');
  p.style.color = 'var(--text-muted)';
  p.textContent = t('plugins.page.unavailable_hint');
  box.append(h, p);
  app.appendChild(box);
}

export async function render(app, hash = window.location.hash) {
  cleanup();
  const gen = ++generation;
  const target = parsePluginRoute(hash);
  if (!target) { unavailable(app); return; }
  const list = await getPluginPages();
  // The route may have moved on (or come back) while the list loaded.
  if (gen !== generation || window.location.hash !== hash) return;
  let role = list.role;
  const pages = list.pages;
  const page = pages.find((p) => p.plugin_id === target.pluginId && p.id === target.pageId);
  const rel = page ? framePath(page.url, target.pluginId) : null;
  if (!page || !rel) { unavailable(app); return; }

  app.textContent = '';
  const header = document.createElement('div');
  header.className = 'page-header';
  const titles = document.createElement('div');
  const h1 = document.createElement('h1');
  h1.textContent = page.title;
  const sub = document.createElement('div');
  sub.className = 'subtitle';
  sub.textContent = t('plugins.page.from', { name: page.plugin_name || page.plugin_id });
  titles.append(h1, sub);
  header.appendChild(titles);

  const frame = document.createElement('iframe');
  frame.title = page.title;
  frame.className = 'plugin-page-frame';
  frame.setAttribute('referrerpolicy', 'same-origin');
  frame.style.cssText = 'display:block;width:100%;height:calc(100vh - 170px);min-height:420px;border:1px solid var(--border);border-radius:8px;background:var(--bg-card)';

  const origin = window.location.origin;
  const send = () => {
    const w = frame.contentWindow;
    if (!w) return;
    const u = currentUser();
    const context = buildContext({ workspaceId: u && u.current_workspace_id, role, theme: themeId(), locale: getLanguage() });
    // targetOrigin is our own origin: if the frame was navigated elsewhere, the browser drops it.
    w.postMessage(contextMessage(context), origin);
  };
  const onMessage = (event) => {
    if (!isFrameHello(event, frame.contentWindow, origin)) return;
    send();
  };
  window.addEventListener('message', onMessage);
  frame.addEventListener('load', send);
  // Theme switched in Settings > Appearance (or by the broadcast view): send it again.
  const themeWatch = typeof MutationObserver === 'function' ? new MutationObserver(send) : null;
  if (themeWatch) themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  // /me refreshed: the active workspace or the person's role can change under an open page. Ask the
  // server again (role is computed there); a page this person may no longer open is taken away.
  const onUserRefreshed = () => {
    getPluginPages(true).then((fresh) => {
      if (gen !== generation) return;
      if (!fresh.pages.some((p) => p.plugin_id === target.pluginId && p.id === target.pageId)) {
        cleanup();
        unavailable(app);
        return;
      }
      role = fresh.role;
      send();
    });
  };
  window.addEventListener('user-refreshed', onUserRefreshed);
  teardown = () => {
    window.removeEventListener('message', onMessage);
    window.removeEventListener('user-refreshed', onUserRefreshed);
    if (themeWatch) themeWatch.disconnect();
  };

  // Listeners first, then the address: a fast page's hello cannot arrive before we listen.
  frame.src = `/plugins/${target.pluginId}/${rel}`;
  app.append(header, frame);
}

export function cleanup() {
  generation++;
  if (teardown) { const f = teardown; teardown = null; f(); }
}
