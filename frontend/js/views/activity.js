import { meshCapability } from '../api.js';
import { showToast } from '../components/toast.js';
import { esc } from '../utils.js';
import { t } from '../i18n.js';
import { isEventAction, formatEvent, formatDetails, rowActor } from '../components/activity-format.js';

// A refused request must reject, not resolve.
//
// This helper used to end in `.then(r => r.json())`, so a 403/404/500 body resolved as an ordinary
// value and the surrounding try/catch was unreachable — every handler took the failure for success.
// Concretely: deleting a built-in layout template showed "Layout deleted" while the server had
// returned 403 and the template was still there, and a rejected platform-role change showed "Role
// updated" while the dropdown kept displaying a value the server refused (its revert lives only in
// the dead catch). The shared client in api.js has always thrown on !res.ok; these local copies did
// not. Same contract now, including the 401 session-expiry reload.
const API = (url) => fetch('/api' + url, { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }}).then(async (r) => {
  if (r.status === 401) { localStorage.removeItem('token'); window.location.reload(); throw new Error(t('api.err.session_expired')); }
  if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error(e.error || t('common.request_failed_status', { status: r.status })); }
  return r.json();
});

/*
 * ⚠️ ONE PLACE FOR "WHAT IS WRONG RIGHT NOW", INCLUDING OTHER SERVERS.
 *
 * Open alerts used to have a mesh-only inbox under Servers, which meant two screens answering the
 * same question — and with two, the one an operator does not have open is always the one holding
 * the answer. This section shows local incidents and incidents from connected servers together,
 * because to the person on call there is no such thing as "a remote outage": there is an outage.
 *
 * The rollup matters most when the answer is THIS server. When most connected sites go quiet at
 * once, the honest reading is "suspect our own connection", not "forty sites are down" — the latter
 * dispatches engineers to premises that are fine.
 */
async function renderAlerts() {
  const el = document.getElementById('alertsPanel');
  if (!el) return;

  let mesh = null;
  // A server with no mesh simply has no remote half; that is not an error worth showing.
  // #329: and on a server that says outright it is not a hub, do not even ask — /alerts is a hub
  // route, so this was a guaranteed 404 every time the Activity view opened.
  if (meshCapability('hub') !== false) {
    try { mesh = await API('/mesh/alerts'); } catch (e) { mesh = null; }
  }

  const local = (mesh && mesh.local) || [];
  const remote = (mesh && mesh.alerts) || [];
  const rollups = ((mesh && mesh.rollups) || []).filter((r) => r.suspectSelf);

  if (!local.length && !remote.length) {
    el.innerHTML = `<div style="padding:12px 0;color:var(--text-muted);font-size:13px">
      ${esc(t(mesh ? 'activity.alerts.none_mesh' : 'activity.alerts.none'))}</div>`;
    return;
  }

  const when = (sec) => (sec ? new Date(sec * 1000).toLocaleString() : '');
  const row = (label, where, since, remoteRow) => `
    <div style="display:flex;gap:12px;padding:10px 0;border-bottom:1px solid var(--border);align-items:center">
      <div style="width:8px;height:8px;border-radius:50%;background:${remoteRow ? '#f59e0b' : '#ef4444'};flex-shrink:0"></div>
      <div style="flex:1;min-width:0">
        <div style="font-size:13px"><strong>${esc(label)}</strong></div>
        <div style="font-size:12px;color:var(--text-muted)">${esc(where)}</div>
      </div>
      <div style="font-size:11px;color:var(--text-muted);white-space:nowrap">${esc(when(since))}</div>
    </div>`;

  el.innerHTML = `
    ${rollups.map((r) => `
      <div style="border-inline-start:3px solid var(--warning,#f59e0b);padding:10px 12px;margin-bottom:10px;background:var(--bg-card)">
        <strong>${esc(t('activity.alerts.check_self'))}</strong>
        <div style="font-size:12px;color:var(--text-muted);margin-top:4px">${esc(r.summary)}</div>
      </div>`).join('')}
    ${local.map((i) => row(String(i.metric || '').replace(/[_-]/g, ' '),
                           i.device_id ? t('activity.alerts.this_server_device', { device: i.device_id }) : t('activity.alerts.this_server'),
                           i.opened_at, false)).join('')}
    ${remote.map((a) => row(String(a.alert_type || '').replace(/[_-]/g, ' '),
                            // ⚠️ Says which server, and whether we can currently SEE that server.
                            // "Last known" on an alert is not pedantry: acting on a stale alert from
                            // an unreachable site is how somebody drives to a screen that is fine.
                            a.stale ? t('activity.alerts.remote_stale', { node: String(a.origin_node_id || '').slice(0, 8) }) : String(a.origin_node_id || '').slice(0, 8),
                            a.opened_at, true)).join('')}`;
}

export async function render(container) {
  container.innerHTML = `
    <div class="page-header">
      <div><h1>${t('activity.title')} <span class="help-tip" data-tip="${t('activity.help_tip')}">?</span></h1><div class="subtitle">${t('activity.subtitle')}</div></div>
    </div>
    <div class="settings-section" style="margin-bottom:20px">
      <h3 style="font-size:14px;margin-bottom:4px">${esc(t('activity.alerts.open'))}</h3>
      <div id="alertsPanel"><div style="color:var(--text-muted);font-size:13px">${esc(t('common.loading'))}</div></div>
    </div>
    <h3 style="font-size:14px;margin-bottom:8px">${esc(t('activity.recent'))}</h3>
    <div id="activityList"><div class="empty-state"><h3>${t('common.loading')}</h3></div></div>
    <div style="text-align:center;margin-top:16px">
      <button class="btn btn-secondary btn-sm" id="loadMoreBtn" style="display:none">${t('activity.load_more')}</button>
    </div>
  `;

  let offset = 0;
  const limit = 50;

  async function loadActivity(append = false) {
    try {
      const items = await API(`/activity?limit=${limit}&offset=${offset}`);
      const list = document.getElementById('activityList');

      if (!append) list.innerHTML = '';

      if (items.length === 0 && offset === 0) {
        list.innerHTML = `<div class="empty-state"><h3>${t('activity.empty_title')}</h3><p>${t('activity.empty_desc')}</p></div>`;
        return;
      }

      const html = items.map(item => {
        const time = new Date(item.created_at * 1000);
        const timeStr = time.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ' +
                        time.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
        const icon = getActionIcon(item.action);
        // The request finished with a refusal or an error: word it as an attempt (see notCompleted).
        const failed = notCompleted(item);
        const who = rowActor(item, t);

        return `
          <div style="display:flex;gap:12px;padding:12px 0;border-bottom:1px solid var(--border);align-items:flex-start">
            <div style="width:32px;height:32px;border-radius:50%;background:var(--bg-card);display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:14px">${icon}</div>
            <div style="flex:1;min-width:0">
              <div style="font-size:13px">
                <strong>${esc(who.actor)}</strong>
                <span style="color:var(--text-secondary)"> ${esc(eventLabel(item.action) || formatAction(item.action, failed))}</span>
              </div>
              ${failed ? `<div style="font-size:12px;color:var(--warning,#d97706);margin-top:2px">${esc(t('activity.not_completed', { code: item.status_code }))}</div>` : ''}
              ${item.details && !failed ? `<div style="font-size:12px;color:var(--text-muted);margin-top:2px;overflow-wrap:anywhere">${esc(formatDetails(item.details))}</div>` : ''}
              ${who.note ? `<div style="font-size:12px;color:var(--text-muted);margin-top:2px">${esc(who.note)}</div>` : ''}
            </div>
            <div style="font-size:11px;color:var(--text-muted);white-space:nowrap;flex-shrink:0">${timeStr}</div>
          </div>
        `;
      }).join('');

      if (append) {
        list.insertAdjacentHTML('beforeend', html);
      } else {
        list.innerHTML = html;
      }

      document.getElementById('loadMoreBtn').style.display = items.length >= limit ? '' : 'none';
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  document.getElementById('loadMoreBtn').onclick = () => {
    offset += limit;
    loadActivity(true);
  };

  loadActivity();
  renderAlerts();
}

function getActionIcon(action) {
  if (action.includes('DELETE')) return '&#128465;';
  if (action.includes('POST') && action.includes('content')) return '&#128228;';
  if (action.includes('POST') && action.includes('provision')) return '&#128279;';
  if (action.includes('POST') && action.includes('assignment')) return '&#128203;';
  if (action.includes('alert')) return '&#128276;';
  if (action.includes('PUT')) return '&#9998;';
  if (action.includes('POST')) return '&#10133;';
  return '&#128196;';
}

// A named audit event ('data_source.create', 'release:playlist') is not a request: it has its own
// wording (components/activity-format.js). Requests and the offline alert get null: formatAction.
function eventLabel(action) {
  return action !== 'alert:device_offline' && isEventAction(action) ? formatEvent(action, t) : null;
}

// <outcome>
/*
 * Every row carries the status its request finished with (activity_log.status_code). 400 and up
 * means it was refused or failed, and the row must not read as a thing that happened: a widget
 * save the server refused was listed as "created widget", a wrong pairing code as "device paired".
 * Rows from before the status was recorded have none and read as they always did.
 */
function notCompleted(item) {
  const code = Number(item && item.status_code);
  return Number.isFinite(code) && code >= 400;
}

// Action verbs are user-visible; translate them through t() so they switch languages with the rest
// of the UI, verb then noun as in English.
//
// The server logs a request as `${method} ${baseUrl}${route.path}`: 'POST /api/schedules/',
// 'PUT /api/walls/:id/devices'. QA pass 4 (ui4-3): the old string replacements ate 'POST /api/'
// with its slash, so no noun ('/schedules', '/walls', ...) ever matched and the page showed the
// route template. Now the path is split into segments, parameters (':id') dropped, and the first
// segment (or a known sub-route of it) names the thing. An unknown resource reads as its own word
// ('data sources'), never as a route template.
const ACTIVITY_NOUNS = {
  content: 'activity.noun_content',
  devices: 'activity.noun_device',
  assignments: 'activity.noun_assignment',
  layouts: 'activity.noun_layout',
  widgets: 'activity.noun_widget',
  schedules: 'activity.noun_schedule',
  walls: 'activity.noun_video_wall',
  playlists: 'activity.noun_playlist',
  groups: 'activity.noun_group',
  'member-groups': 'activity.noun_member_group',
  'data-sources': 'activity.noun_data_source',
  'slide-decks': 'activity.noun_slide_deck',
  kiosk: 'activity.noun_kiosk',
  workspaces: 'activity.noun_workspace',
  automation: 'activity.noun_automation',
  provision: 'activity.noun_device_pairing',
};
const ACTIVITY_SUB_NOUNS = {
  'assignments/device': 'activity.noun_playlist_assignment',
  'playlists/assign': 'activity.noun_playlist_assignment',
  'playlists/items': 'activity.noun_playlist_item',
  'workspaces/invites': 'activity.noun_invite',
  'automation/emergency': 'activity.noun_emergency_alert',
};
// Requests that are a sentence of their own when they succeeded.
const ACTIVITY_PHRASES = {
  'POST provision/pair': 'activity.action_paired_device',
  'POST content/remote': 'activity.action_added_remote_content',
  'POST playlists/publish': 'activity.action_published_playlist',
  'POST automation/emergency/raise': 'activity.action_raised_emergency',
  'POST automation/emergency/end': 'activity.action_ended_emergency',
};
const ACTIVITY_VERBS = {
  POST: ['activity.verb_created', 'activity.verb_create_failed'],
  PUT: ['activity.verb_updated', 'activity.verb_update_failed'],
  PATCH: ['activity.verb_updated', 'activity.verb_update_failed'],
  DELETE: ['activity.verb_deleted', 'activity.verb_delete_failed'],
};
function formatAction(action, failed) {
  const a = String(action || '');
  if (a === 'alert:device_offline') return t('activity.alert_device_offline');
  const sp = a.indexOf(' ');
  const method = a.slice(0, sp);
  const route = a.slice(sp + 1);
  if (sp < 0 || !ACTIVITY_VERBS[method] || !(route === '/api' || route.startsWith('/api/')) || /\s/.test(route)) return a;
  const segs = route.slice(4).split('/').filter((p) => p && !p.startsWith(':'));
  const phrase = !failed && ACTIVITY_PHRASES[`${method} ${segs.join('/')}`];
  if (phrase) return t(phrase);
  const verb = t(ACTIVITY_VERBS[method][failed ? 1 : 0]);
  const key = (segs.length > 1 && ACTIVITY_SUB_NOUNS[`${segs[0]}/${segs[1]}`]) || ACTIVITY_NOUNS[segs[0]];
  const noun = key ? t(key) : (segs[0] || '').replace(/[-_]+/g, ' ');
  return noun ? `${verb} ${noun}` : verb;
}
// </outcome>

export function cleanup() {}
