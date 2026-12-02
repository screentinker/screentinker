/*
 * #962: connect a screen by scanning the QR code on its pairing screen.
 *
 * The QR is a deep link, `/app#/pair?code=123456` (server/lib/pair-link.js builds it). Opening it
 * lands here: a "Connect this screen?" dialog with the code filled in and the workspace it will join.
 *
 * ⚠️ NEVER PAIRS ON ITS OWN. A QR code on a screen in a public place can be scanned by anyone, and a
 * link can be sent to anyone; if opening it claimed the screen, a passer-by's signed-in phone (or a
 * link in an email) would silently pull a stranger's screen into their workspace, or push the
 * holder's content onto a screen they never meant to connect. The dialog asks; only the Connect
 * button calls POST /api/provision/pair, the same call the Add screen dialog makes, so its rate
 * limit, failed-guess lockout, code expiry and plan checks all apply unchanged.
 *
 * The code is validated strictly (six ASCII digits) before it is used anywhere, and it is only ever
 * put on the page with textContent / input.value, never as markup.
 *
 * Signed out: the code is stashed (sessionStorage, 15 minutes) so it survives the sign-in, single
 * sign-on round trips included, and the dialog opens once the session exists. sessionStorage, not
 * localStorage: every sign-in flow (password, OIDC, SAML) returns in the SAME tab via a redirect,
 * so the tab's own storage is enough, and a code can never linger for another tab or a later
 * session on a shared computer.
 *
 * ⚠️ READ, THEN DELETE ONLY WHEN THE PERSON IS DONE WITH IT (Connect, Cancel, close). Deleting on the
 * first read lost the code whenever that read happened in a page that went away before its dialog
 * showed (a sign-in's last load, a reload, a route() that ran in the page being left): the next page
 * found nothing and the scan silently did nothing. Each page opens the dialog at most once per code.
 */
import { api } from '../api.js';
import { t } from '../i18n.js';
import { esc } from '../utils.js';
import { showToast } from './toast.js';
import { openModal, switchWorkspaceTo } from './corporate-ui.js';

export const PAIR_ROUTE = '#/pair';
const CODE_RE = /^[0-9]{6}$/;
const STASH_KEY = 'st_pending_pair';
const STASH_TTL_MS = 15 * 60 * 1000;

export function isPairRoute(hash) {
  return hash === PAIR_ROUTE || String(hash || '').startsWith(PAIR_ROUTE + '?');
}

/** The pairing code in a `#/pair?code=…` hash, or null unless it is exactly six digits. */
export function parsePairHash(hash) {
  if (!isPairRoute(hash)) return null;
  const q = String(hash).slice(PAIR_ROUTE.length + 1);
  let code = null;
  try { code = new URLSearchParams(q).get('code'); } catch (_) { return null; }
  return typeof code === 'string' && CODE_RE.test(code) ? code : null;
}

export function pairHash(code) {
  return CODE_RE.test(String(code || '')) ? `${PAIR_ROUTE}?code=${code}` : null;
}

/** Keep the code across a sign-in. Only a valid code is ever stored. */
export function stashPendingPair(code) {
  if (!CODE_RE.test(String(code || ''))) return;
  try { sessionStorage.setItem(STASH_KEY, JSON.stringify({ code: String(code), at: Date.now() })); } catch (_) { /* storage off: the link just has to be opened again */ }
}

export function clearPendingPair() {
  try { sessionStorage.removeItem(STASH_KEY); } catch (_) { /* storage off */ }
}

/** The stashed code if still fresh and valid, left in place (see above); a stale or bad one is dropped. */
export function peekPendingPair() {
  let v = null;
  try { v = JSON.parse(sessionStorage.getItem(STASH_KEY) || 'null'); } catch (_) { v = null; }
  if (!v) { clearPendingPair(); return null; }
  if (typeof v.code !== 'string' || !CODE_RE.test(v.code) || !(Date.now() - Number(v.at) < STASH_TTL_MS)) {
    clearPendingPair();
    return null;
  }
  return v.code;
}

const canPairInto = (w) => !!w && (w.can_admin || w.workspace_role !== 'workspace_viewer');

let openDialog = null;
let dialogCode = null;   // the code this page's dialog is for (set before the async /me, so a second route() is a no-op)

/**
 * Ask the signed-in person whether to connect the screen showing `code`, and where.
 * Resolves once the dialog is up (or immediately when the code is invalid).
 */
export async function openPairLinkDialog(code) {
  if (!CODE_RE.test(String(code || ''))) {
    showToast(t('pair_link.invalid'), 'error');
    return;
  }
  if (dialogCode === code) return;   // already open (or opening) for this code in this page
  if (openDialog) openDialog.close();
  dialogCode = code;

  let me = null;
  try { me = await api.getMe(); } catch (_) { me = null; }
  const all = (me && Array.isArray(me.accessible_workspaces)) ? me.accessible_workspaces : [];
  const currentId = me && me.current_workspace_id;
  const current = all.find((w) => w.id === currentId) || null;
  const targets = all.filter(canPairInto);
  // ⚠️ Without /me we cannot say which workspace the screen would join, so we do not offer to pair
  // at all: a screen must never land in a workspace the person was not shown.
  const known = !!(me && currentId && current);
  const canHere = known && canPairInto(current);

  const options = targets.map((w) => {
    const label = w.organization_name && w.organization_name !== w.name ? `${w.name} (${w.organization_name})` : w.name;
    return `<option value="${esc(w.id)}"${w.id === currentId ? ' selected' : ''}>${esc(label || w.id)}</option>`;
  }).join('');
  const needsPick = known && !canHere && targets.length > 0;

  const m = openModal({
    title: t('pair_link.title'),
    body: `
      <p class="modal-description" style="margin-bottom:14px">${esc(t('pair_link.intro'))}</p>
      <div class="form-group">
        <label for="pairLinkCode">${esc(t('add_display.pairing_code'))}</label>
        <input type="text" id="pairLinkCode" class="pairing-input" readonly inputmode="numeric" autocomplete="off">
      </div>
      ${!known ? `<p class="corp-notice" id="pairLinkNoWs">${esc(t('pair_link.no_workspace'))}</p>` : ''}
      ${known && (targets.length > 1 || needsPick) ? `
      <div class="form-group">
        <label for="pairLinkWs">${esc(t('pair_link.workspace'))}</label>
        <select id="pairLinkWs" class="input" style="width:100%">
          ${needsPick ? `<option value="" selected>${esc(t('pair_link.choose_workspace'))}</option>` : ''}
          ${options}
        </select>
        <div class="corp-help" id="pairLinkWsHint" style="display:none;margin-top:6px">${esc(t('pair_link.switch_hint'))}</div>
      </div>` : (current ? `<p class="corp-help" style="margin-bottom:12px">${esc(t('pair_link.into', { name: current.name || '' }))}</p>` : '')}
      <div class="form-group">
        <label for="pairLinkName">${esc(t('add_display.display_name'))}</label>
        <input type="text" id="pairLinkName" class="input" maxlength="120" placeholder="${esc(t('add_display.name_placeholder'))}">
      </div>
      <p class="corp-help">${esc(t('pair_link.warning'))}</p>
      ${known && !canHere && !targets.length ? `<p class="corp-notice">${esc(t('common.read_only_note'))}</p>` : ''}`,
    footer: `<button type="button" class="btn btn-secondary" data-corp-close>${esc(t('common.cancel'))}</button>
             <button type="button" class="btn btn-primary" id="pairLinkConfirm">${esc(t('pair_link.confirm'))}</button>`,
    // Closed by Connect, Cancel, the X or Escape: the person is done with this code.
    onClose: () => { if (openDialog === m) { openDialog = null; dialogCode = null; clearPendingPair(); } },
  });
  openDialog = m;
  m.overlay.id = 'pairLinkModal';
  m.overlay.style.display = 'flex';
  m.q('#pairLinkCode').value = code;   // value, never markup

  const btn = m.q('#pairLinkConfirm');
  const sel = m.q('#pairLinkWs');
  const hint = m.q('#pairLinkWsHint');
  const sync = () => {
    const picked = sel ? sel.value : currentId;
    const switching = !!(sel && picked && picked !== currentId);
    if (hint) hint.style.display = switching ? '' : 'none';
    btn.textContent = switching ? t('pair_link.switch_confirm') : t('pair_link.confirm');
    btn.disabled = !known || (sel ? !picked : !canHere);
  };
  if (sel) sel.addEventListener('change', sync);
  sync();

  btn.addEventListener('click', async () => {
    const picked = sel ? sel.value : currentId;
    if (!known || !picked) return;
    btn.disabled = true;
    // Another workspace: switching mints a new session for it and reloads, and the same deep link
    // opens this dialog again there, so the person confirms in the workspace the screen will join.
    if (sel && picked !== currentId) {
      try { await switchWorkspaceTo(picked, pairHash(code)); } catch (e) { showToast(e.message || t('pair_link.failed'), 'error'); btn.disabled = false; }
      return;
    }
    const name = (m.q('#pairLinkName').value || '').trim();
    try {
      await api.pairDevice(code, name || undefined);
      m.close();
      showToast(t('dashboard.toast.display_paired'), 'success');
      window.dispatchEvent(new CustomEvent('st:screen-paired'));
      // The dashboard re-reads its list on the next hashchange; this one is already on '#/'.
      if (window.location.hash === '#/' || !window.location.hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
    } catch (err) {
      if (err && err.planPromptShown) { m.close(); return; }
      showToast((err && err.message) || t('pair_link.failed'), 'error');
      btn.disabled = false;
    }
  });
  return m;
}
