'use strict';

/*
 * The server-rendered "paused" page a suspended screen plays (hosted service only).
 *
 * ⚠️ WHY IT EXISTS. A suspended screen (lapsed trial, or beyond the plan's screen limit) is sent
 * `{ suspended: true, ... }`. Android builds up to 3.2.6 put a card up but kept cycling the cached
 * playlist behind it, and the next item took the card down: on prod one such screen logged 48,536
 * plays in 7 days. Those builds never read `assignments` when `suspended` is set, so the client fix
 * cannot reach them and no flag can stop them.
 *
 * So the payload is split on the `player.suspend_hold` capability (ws/deviceSocket.js
 * buildPlaylistPayload):
 *   - a player that declares it honours the hold itself: it gets the suspended card payload (with
 *     this one item too, which it ignores while suspended);
 *   - every other player gets ONE item and no `suspended` flag: this page, as a widget item with a
 *     reserved id. An old player then replaces its playlist with it, which is the only lever left.
 *
 * The page is public like every /api/widgets/:id/render (a sandboxed player iframe carries no
 * credentials), and it is safe to be: the text is one of two FIXED strings chosen by the reserved
 * id itself, never by the query or by a device lookup, so it renders nothing a caller controls and
 * reveals nothing about any screen. No customer content, nothing a customer can edit.
 *
 * The id is reserved and recognisable (prefix `st-paused-card`): proof-of-play for it is never
 * written (ws/deviceSocket.js play_start / play_offline), so it cannot reach reports, billing or
 * analytics.
 */

const PREFIX = 'st-paused-card';

/* The card text, one place. checkDeviceAccess returns these, so the page and the card agree. */
const REASONS = {
  trial_expired: {
    id: PREFIX + '-trial',
    message: 'Trial Expired',
    detail: 'Your free Pro trial has ended and this display is beyond the Free plan\'s limit. Upgrade your plan to keep it running.',
  },
  device_limit: {
    id: PREFIX,
    message: 'Device Limit Reached',
    detail: 'Upgrade your plan to activate this display.',
  },
};

/* Long, so an old player does not churn (and re-request the page) every few seconds. */
const DURATION_SEC = 3600;
/* Bumped when the page itself changes, so a player that cached a rev-pinned render reloads it. */
const RENDER_REV = 1;

function isPausedCardId(id) {
  return typeof id === 'string' && (id === PREFIX || id.startsWith(PREFIX + '-'));
}

function reasonFor(id) {
  for (const k of Object.keys(REASONS)) if (REASONS[k].id === id) return k;
  return null;
}

function textFor(reason) {
  return REASONS[reason] || REASONS.device_limit;
}

/** The one playlist item: shaped like any widget assignment so every player version mounts it. */
function item(reason) {
  const t = textFor(reason);
  return {
    id: 0,
    content_id: null,
    widget_id: t.id,
    widget_type: 'paused',
    widget_name: t.message,
    widget_rev: RENDER_REV,
    widget_config: null,
    filename: t.message,
    mime_type: null,
    filepath: null,
    file_size: 0,
    remote_url: null,
    duration_sec: DURATION_SEC,
    sort_order: 0,
    enabled: 1,
    muted: 0,
    // Players that read it leave it out of proof-of-play; the server drops it for those that don't.
    log_play: 0,
    schedules: [],
  };
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);

/**
 * The page for a reserved id, or null for any other id. Responsive (vmin units, flex centring), so
 * it reads on any orientation and resolution, and it runs no script.
 */
function renderHtml(id) {
  const reason = reasonFor(id);
  if (!reason) return null;
  const t = REASONS[reason];
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(t.message)}</title>
<style>
  html,body{margin:0;height:100%;background:#0f172a;color:#f1f5f9;
    font-family:system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
  body{display:flex;align-items:center;justify-content:center;text-align:center;overflow:hidden}
  main{max-width:86vw;padding:4vmin}
  h1{font-size:8vmin;line-height:1.15;margin:0 0 3vmin;font-weight:700}
  p{font-size:4vmin;line-height:1.4;margin:0 0 6vmin;color:#cbd5e1}
  .brand{font-size:3vmin;letter-spacing:.08em;color:#94a3b8;text-transform:uppercase}
</style></head>
<body><main>
<h1>${esc(t.message)}</h1>
<p>${esc(t.detail)}</p>
<div class="brand">ScreenTinker</div>
</main></body></html>`;
}

module.exports = { PREFIX, REASONS, DURATION_SEC, RENDER_REV, isPausedCardId, reasonFor, textFor, item, renderHtml };
