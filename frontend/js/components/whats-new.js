// "What changed?" — answered once, when the answer is new.
//
// Until now an upgrade was invisible from inside the product. The admin page could tell you a
// newer version existed and offer to install it, the nav grew a badge, and Settings showed a
// number — and then nothing ever said what you got. Someone found out by noticing.
//
// ⚠️ ONCE PER VERSION, NOT ONCE EVER. getting-started.js next door stores a boolean, which is
// right for a checklist you finish. A release note is finished only until the next release, so the
// stored value is the VERSION that was seen: 2.0.1 read and put away says nothing about 2.0.2. The
// same key therefore cannot be "dismissed forever", which is deliberate — an upgrade the operator
// never heard about is the problem being fixed.
//
// ⚠️ AND IT IS NEVER A MODAL. It sits in the page above the dashboard and can be ignored. A person
// signing in at 8am to find out why a screen is black must be able to get past it without reading
// it, which is exactly what a release-notes dialog in the way of the product does not allow.

import { t } from '../i18n.js';

const SEEN_KEY = 'rd_whatsnew_seen';

/** The version whose notes this browser has already put away, or null. */
export function seenVersion() {
  try { return localStorage.getItem(SEEN_KEY); } catch { return null; }
}

/**
 * Has this version's panel been dismissed here?
 *
 * A private window, cleared site data or a second browser all answer "no", and that is fine: the
 * cost of showing it twice is a box someone closes again, and there is no server state worth
 * adding a column for.
 */
export function isSeen(version) {
  return !!version && seenVersion() === version;
}

export function markSeen(version) {
  try { if (version) localStorage.setItem(SEEN_KEY, version); } catch { /* private mode: show again */ }
}

/**
 * Is there anything to fetch? app.js publishes the running version on window.__ST_VERSION from the
 * poll it already makes, so a browser that has put away the notes for the build it is looking at
 * costs one localStorage read and no request — which is every dashboard load until the next
 * upgrade. When the version is not known yet (first paint beat the version poll) we fetch and let
 * render() decide, because guessing wrong here means never announcing a release.
 */
export function shouldFetch() {
  let known = null;
  try { known = (typeof window !== 'undefined' && window.__ST_VERSION) || null; } catch { /* */ }
  return !known || !isSeen(known);
}

/** Fetch the running version's notes plus the history. Never throws — the panel is optional. */
export async function fetchNotes() {
  try {
    const res = await fetch('/api/release-notes');
    if (!res.ok) return null;
    const data = await res.json();
    return data && typeof data.version === 'string' ? data : null;
  } catch { return null; }
}

/*
 * Notes are authored by us in release-notes.json, not entered by a user — but they still go through
 * the DOM as text rather than markup. A release note has no reason to carry HTML, and an escaping
 * habit that has exceptions is not a habit.
 */
function li(text) {
  const el = document.createElement('li');
  el.style.cssText = 'margin-bottom:6px;line-height:1.5';
  el.textContent = text;
  return el;
}

/*
 * THE OPTIONAL PART OF AN ENTRY: title, type, intro, highlights, availability. Most releases have
 * none of it and render exactly as before; a release that is more than a list of changes (a
 * security release, a community gift) can say so. The shape and limits are in RELEASING.md and
 * enforced by test/release-notes.test.js, but this side still checks every field it touches: the
 * page should survive a hand-edited file rather than trust it. Unknown types and malformed fields
 * are skipped, never shown raw. Built by createElement and textContent only.
 */
const BADGES = {
  security: { key: 'whatsnew.type_security', css: 'background:var(--danger-dim);color:var(--danger-text)' },
  'community-gift': { key: 'whatsnew.type_community_gift', css: 'background:var(--success-dim);color:var(--success)' },
};

const plain = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '');

/**
 * The link a highlight may carry, or '' when it is not one: https, a path on this server, or a
 * dashboard route. Same rule as isSafeLink in server/lib/release-notes.js (the test pins the two
 * together). A backslash is refused because a browser reads "/\host" as "//host".
 */
export function safeLink(v) {
  if (typeof v !== 'string' || v.length > 200) return '';
  return /^(https:\/\/[^\s<>"'`\\]+|\/(?!\/)[^\s<>"'`\\]*|#\/[^\s<>"'`\\]*)$/.test(v) ? v : '';
}

/**
 * The block above the plain notes list, or null when the entry has none of the optional fields.
 * doc and tr are parameters so the test can build it against a fake document that refuses markup.
 */
export function buildSpecial(entry, { doc = document, tr = t, compact = false } = {}) {
  if (!entry || typeof entry !== 'object') return null;
  const mk = (tag, css, text) => {
    const e = doc.createElement(tag);
    if (css) e.style.cssText = css;
    if (text) e.textContent = text;
    return e;
  };
  const size = compact ? 12 : 13;
  const badge = Object.prototype.hasOwnProperty.call(BADGES, entry.type) ? BADGES[entry.type] : null;
  const title = plain(entry.title);
  const intro = plain(entry.intro);
  const availability = plain(entry.availability);
  const highlights = (Array.isArray(entry.highlights) ? entry.highlights : [])
    .filter((h) => h && typeof h === 'object' && plain(h.name))
    .slice(0, 4);
  if (!badge && !title && !intro && !availability && highlights.length === 0) return null;

  const box = mk('div', `margin-bottom:${compact ? 8 : 12}px`);

  if (badge || title) {
    const head = mk('div', 'display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:6px');
    if (badge) {
      head.appendChild(mk('span',
        `${badge.css};font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;white-space:nowrap`,
        tr(badge.key)));
    }
    if (title) head.appendChild(mk('div', `font-weight:600;font-size:${compact ? 13 : 14}px;color:var(--text-primary)`, title));
    box.appendChild(head);
  }

  if (intro) box.appendChild(mk('div', `color:var(--text-secondary);font-size:${size}px;line-height:1.5;margin-bottom:8px`, intro));

  if (highlights.length) {
    const ul = mk('ul', 'list-style:none;padding:0;margin:0 0 8px 0');
    for (const h of highlights) {
      const item = mk('li', `margin-bottom:8px;font-size:${size}px;line-height:1.5`);
      item.appendChild(mk('div', 'font-weight:600;color:var(--text-primary)', plain(h.name)));
      const desc = plain(h.description);
      if (desc) item.appendChild(mk('div', 'color:var(--text-secondary)', desc));
      const href = safeLink(h.link);
      if (href) {
        const a = mk('a', 'color:var(--accent);font-size:12px', tr('whatsnew.learn_more'));
        a.href = href;
        if (href.startsWith('https://')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
        item.appendChild(a);
      }
      ul.appendChild(item);
    }
    box.appendChild(ul);
  }

  if (availability) {
    const note = mk('div',
      `border-inline-start:3px solid var(--accent);background:var(--bg-primary);padding:6px 10px;border-radius:4px;font-size:${compact ? 11 : 12}px;color:var(--text-secondary);line-height:1.5;margin-bottom:8px`);
    note.appendChild(mk('span', 'font-weight:600;color:var(--text-primary);margin-inline-end:6px', tr('whatsnew.availability')));
    note.appendChild(mk('span', '', availability));
    box.appendChild(note);
  }

  // With highlights carrying the headline, the plain notes below read as the rest of the release.
  if (highlights.length && Array.isArray(entry.notes) && entry.notes.length) {
    box.appendChild(mk('div', `font-weight:600;font-size:${compact ? 11 : 12}px;color:var(--text-muted);margin-top:4px`, tr('whatsnew.also_new')));
  }
  return box;
}

/**
 * QA pass 3 (journey-f14): nobody here ever ran an older version, so there is nothing "new": a
 * self-hosted install that was never upgraded (/me install_upgraded false), or an account made on or
 * after this release's date. The notes stay under Settings > About.
 */
export function neverRanOlder(user, data) {
  if (!user || !data || !data.current) return false;
  if (user.self_hosted === true && user.install_upgraded === false) return true;
  const released = Date.parse(String(data.current.date || '') + 'T00:00:00Z');
  const created = Number(user.account_created_at) * 1000;
  return Number.isFinite(released) && Number.isFinite(created) && created > 0 && created >= released;
}

/**
 * The dashboard panel. Renders nothing at all unless there are notes for the running version and
 * this browser has not already seen them.
 *
 * @returns {boolean} whether anything was shown
 */
export function render(host, data, { user = null } = {}) {
  if (!host || !data || !data.current || isSeen(data.version)) return false;
  if (neverRanOlder(user, data)) { markSeen(data.version); return false; }

  host.style.display = '';
  host.innerHTML = `
    <div style="border:1px solid var(--border);border-radius:var(--radius-lg);background:var(--bg-secondary);padding:16px;margin-bottom:16px">
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:10px">
        <div style="font-weight:600;font-size:15px">${t('whatsnew.title', { version: data.version })}</div>
        <button class="btn btn-sm" id="wnDismiss" aria-label="${t('whatsnew.dismiss')}"
          style="color:var(--text-muted);flex:0 0 auto">&#10005;</button>
      </div>
      <div id="wnSpecial"></div>
      <ul id="wnList" style="color:var(--text-secondary);font-size:13px;padding-inline-start:20px;margin:0"></ul>
      <div style="margin-top:12px">
        <a href="#/settings" id="wnFull" style="color:var(--accent);font-size:12px">${t('whatsnew.full_notes')} &rarr;</a>
      </div>
    </div>`;

  const special = buildSpecial(data.current);
  if (special) host.querySelector('#wnSpecial')?.appendChild(special);
  const list = host.querySelector('#wnList');
  for (const note of data.current.notes) list.appendChild(li(note));

  const putAway = () => { markSeen(data.version); host.innerHTML = ''; host.style.display = 'none'; };
  host.querySelector('#wnDismiss')?.addEventListener('click', putAway);
  // Following the link counts as having read it — coming back to a panel you just clicked through
  // would read as the dismissal having failed.
  host.querySelector('#wnFull')?.addEventListener('click', () => markSeen(data.version));
  return true;
}

/**
 * The permanent list, for Settings -> About. Always rendered in full: this is where someone goes
 * ON PURPOSE, so nothing here is hidden behind a "seen" flag, and older versions stay readable for
 * anyone catching up across several upgrades at once.
 */
export function renderHistory(host, data) {
  if (!host || !data || !Array.isArray(data.history) || data.history.length === 0) return false;

  host.innerHTML = `<div style="margin-top:16px"><div style="font-weight:600;font-size:13px;color:var(--text-primary);margin-bottom:8px">${t('whatsnew.history_title')}</div><div id="wnHistoryBody"></div></div>`;
  const body = host.querySelector('#wnHistoryBody');

  data.history.forEach((rel, i) => {
    const block = document.createElement('div');
    block.style.cssText = 'margin-bottom:14px';

    const head = document.createElement('div');
    head.style.cssText = 'font-size:12px;font-weight:600;color:var(--text-secondary);margin-bottom:4px';
    // The running build is marked, because "which of these am I on?" is the first question the
    // list raises and the version number alone above it is easy to miss.
    head.textContent = rel.version === data.version
      ? t('whatsnew.version_current', { version: rel.version, date: rel.date || '' })
      : t('whatsnew.version_line', { version: rel.version, date: rel.date || '' });
    block.appendChild(head);

    const special = buildSpecial(rel, { compact: true });
    if (special) block.appendChild(special);

    const ul = document.createElement('ul');
    ul.style.cssText = 'color:var(--text-muted);font-size:12px;padding-inline-start:18px;margin:0';
    for (const note of rel.notes) ul.appendChild(li(note));
    block.appendChild(ul);

    body.appendChild(block);
    if (i < data.history.length - 1) {
      const hr = document.createElement('div');
      hr.style.cssText = 'border-top:1px solid var(--border);margin-top:12px';
      body.appendChild(hr);
    }
  });
  return true;
}
