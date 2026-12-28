import { api } from '../api.js';
import { t } from '../i18n.js';

/*
 * QA pass 8: an editor whose submission came back with "changes requested" saw it only on the
 * item's approval bar and in Reviews. The home page now lists their own items a reviewer sent back,
 * each with the reviewer's comment and a link to the item. Nothing is shown when there are none.
 *
 * Every value from the server reaches the page through textContent.
 */

const MAX = 5;

/** The caller's own open submissions a reviewer sent back, newest first (GET /approvals/mine). */
export function changesRequested(list) {
  return (Array.isArray(list) ? list : []).filter((s) => s && s.status === 'changes_requested');
}

/** Where the item opens. */
export function itemHref(s) {
  const id = encodeURIComponent(String((s && s.resource_id) || ''));
  switch (s && s.resource_type) {
    case 'playlist': return `#/playlists/${id}`;
    case 'layout': return `#/layout/${id}`;
    case 'slide_deck': return '#/slides';
    case 'widget': return '#/widgets';
    case 'content': return '#/content';
    default: return '#/reviews';
  }
}

/*
 * QA pass 9 (verify9-4): the Simple home mounts the same card. `hrefFor` says where an item opens
 * there (Simple has no Playlists or Reviews page); `moreHref` null shows "and N more" as plain text.
 */
export async function mountChangesRequested(host, { hrefFor = itemHref, moreHref = '#/reviews', max = MAX } = {}) {
  if (!host) return 0;
  let list = [];
  try { list = changesRequested(await api.get('/approvals/mine')); } catch { list = []; }
  host.textContent = '';
  if (!list.length) return 0;
  const card = document.createElement('div');
  card.className = 'card';
  card.setAttribute('role', 'status');
  card.style.cssText = 'margin:0 0 16px;padding:12px 16px;border-inline-start:4px solid var(--warning,#d97706)';
  const title = document.createElement('div');
  title.style.cssText = 'font-weight:600;margin-bottom:6px';
  title.textContent = t('changes_home.title', { n: list.length });
  card.appendChild(title);
  const ul = document.createElement('ul');
  ul.style.cssText = 'margin:0;padding-inline-start:18px;font-size:13px';
  for (const s of list.slice(0, max)) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    // security-ok(url-sink): itemHref (and the Simple home's simpleItemHref) return a fixed '#/...' route; the only dynamic part is an encoded id
    a.href = hrefFor(s);
    a.textContent = s.resource_name || t('changes_home.untitled');
    li.appendChild(a);
    const who = s.reviewer_name || s.reviewer_email;
    const comment = String(s.comment || '').replace(/\s+/g, ' ').trim();
    if (comment || who) {
      const span = document.createElement('span');
      span.style.color = 'var(--text-secondary)';
      span.textContent = ': ' + (who && comment ? t('changes_home.by', { name: who, comment }) : (comment || who));
      li.appendChild(span);
    }
    ul.appendChild(li);
  }
  card.appendChild(ul);
  if (list.length > max) {
    const more = document.createElement(moreHref ? 'a' : 'div');
    // security-ok(url-sink): moreHref is a fixed '#/...' route chosen by the caller, never server data
    if (moreHref) more.href = moreHref;
    more.style.cssText = 'display:inline-block;margin-top:6px;font-size:12px';
    more.textContent = t('changes_home.more', { n: list.length - max });
    card.appendChild(more);
  }
  host.appendChild(card);
  return list.length;
}
