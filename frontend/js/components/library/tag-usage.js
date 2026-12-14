// QA pass 9: removing a tag that a smart playlist chooses by empties that playlist on its screens at
// once, and nothing used to say so. Before a removal the library asks the server which smart
// playlists use the tags (GET /content/tags/usage) and, when any does, names them and asks, pointing
// at Rename instead (which keeps the playlist following the tag).

import { api } from '../../api.js';
import { t } from '../../i18n.js';
import { esc } from '../../utils.js';
import { confirmDialog } from './dialog.js';

/** Resolves true to go ahead with removing `tags`, false to stop. A failed check never blocks. */
export async function confirmTagRemoval(tags) {
  const list = [].concat(tags || []).filter(Boolean);
  if (!list.length) return true;
  let r;
  try { r = await api.tagUsage(list); } catch { return true; }
  const used = (r && Array.isArray(r.smart_playlists)) ? r.smart_playlists : [];
  if (!used.length) return true;
  const rows = used.slice(0, 10).map((p) => `<li>${esc(t('library.tag.smart_row', { name: p.name, tags: (p.tags || []).map((x) => '#' + x).join(', ') }))}</li>`).join('');
  return confirmDialog({
    title: t('library.tag.smart_title'),
    bodyHtml: `<p class="lib-dialog-message">${esc(t('library.tag.smart_lead'))}</p><ul data-tag-smart-list>${rows}</ul><p class="lib-dialog-message">${esc(t('library.tag.smart_hint'))}</p>`,
    confirmLabel: t('library.tag.smart_remove'),
    danger: true,
  });
}
