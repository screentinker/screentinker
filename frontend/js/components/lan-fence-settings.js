/*
 * Settings → Trusted networks (#1007, server/lib/lan-fence.js, docs/lan-fence.md): the networks this
 * workspace's login-free writes (triggers, inbound hooks, room displays, staff links, visitor pages)
 * are accepted from. Workspace admins only: the server answers 403/404 to anyone else and the card
 * stays hidden.
 *
 * Built with DOM nodes and textContent only. The network list is admin-typed text, and nothing typed
 * here is ever parsed as HTML.
 */
import { api } from '../api.js';
import { t } from '../i18n.js';
import { showToast } from './toast.js';

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'text') n.textContent = v;
    else if (k === 'style') n.style.cssText = v;
    else n.setAttribute(k, v);
  }
  for (const k of kids) if (k) n.appendChild(k);
  return n;
}

export async function mountLanFenceSettings(host, workspaceId) {
  if (!host || !workspaceId) return;
  let state;
  try { state = await api.get(`/workspaces/${encodeURIComponent(workspaceId)}/lan-fence`); }
  catch (_) { host.style.display = 'none'; return; }
  host.style.display = '';
  host.replaceChildren();

  host.appendChild(el('h3', { text: t('lanfence.title') }));
  host.appendChild(el('p', { text: t('lanfence.intro'), style: 'font-size:13px;color:var(--text-muted);margin:0 0 10px' }));

  const enabled = el('input', { type: 'checkbox', id: 'lanFenceEnabled' });
  enabled.checked = !!state.enabled;
  host.appendChild(el('label', { style: 'display:flex;gap:8px;align-items:center;font-size:13px;margin-bottom:10px' },
    enabled, el('span', { text: t('lanfence.enabled') })));

  const list = el('textarea', { class: 'input', rows: '3', spellcheck: 'false', id: 'lanFenceCidrs', style: 'font-family:monospace;font-size:12px;max-width:560px', placeholder: '192.168.1.0/24, private' });
  list.value = (state.cidrs || []).join('\n');
  host.appendChild(el('div', { class: 'form-group' },
    el('label', { for: 'lanFenceCidrs', text: t('lanfence.networks') }),
    list,
    el('div', { text: t('lanfence.networks_hint'), style: 'font-size:11px;color:var(--text-muted);margin-top:4px' })));

  const boxes = {};
  const scopeWrap = el('div', { class: 'form-group' }, el('label', { text: t('lanfence.scopes') }));
  for (const s of state.available_scopes || []) {
    const cb = el('input', { type: 'checkbox', 'data-scope': s });
    cb.checked = (state.scopes || []).includes(s);
    boxes[s] = cb;
    scopeWrap.appendChild(el('label', { style: 'display:flex;gap:8px;align-items:flex-start;font-size:13px;margin:4px 0' },
      cb, el('span', {}, el('span', { text: t(`lanfence.scope.${s}`) }), el('br'),
        el('span', { text: t(`lanfence.scope.${s}_hint`), style: 'font-size:12px;color:var(--text-muted)' }))));
  }
  host.appendChild(scopeWrap);

  if (state.instance && state.instance.enabled) {
    host.appendChild(el('p', { text: t('lanfence.instance_on'), style: 'font-size:12px;color:var(--text-muted)' }));
  }
  if (!state.trusted_proxies_configured) {
    host.appendChild(el('p', { text: t('lanfence.no_proxies'), style: 'font-size:12px;color:var(--text-muted)' }));
  }

  const save = el('button', { class: 'btn btn-primary btn-sm', type: 'button', text: t('lanfence.save') });
  host.appendChild(el('div', {}, save));
  save.addEventListener('click', async () => {
    save.disabled = true;
    try {
      const body = {
        enabled: enabled.checked,
        cidrs: list.value.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean),
        scopes: Object.keys(boxes).filter((s) => boxes[s].checked),
      };
      const next = await api.put(`/workspaces/${encodeURIComponent(workspaceId)}/lan-fence`, body);
      list.value = (next.cidrs || []).join('\n');
      enabled.checked = !!next.enabled;
      showToast(t('lanfence.saved'), 'success');
    } catch (err) {
      showToast(err.message || t('lanfence.save_failed'), 'error');
    } finally { save.disabled = false; }
  });
}
