// Readable text for activity_log rows that are named events rather than HTTP requests
// ('data_source.create', 'release:playlist', 'auth:login_success', 'member_group_created'), and for
// their details, which are often a JSON object. The Activity page printed both verbatim.
//
// No imports: views/activity.js passes its translate function, so server/test can load this module on its own.

// Event word -> the verb it reads as. Only the LAST word ('curbside_staff_link_rotated',
// 'request:approved') or the FIRST ('release:playlist', 'admin_create_user') counts as the verb: a
// verb-like word in the middle is part of the name ('workspace_os_update_policy', 'trust.import_done').
const VERB_KEYS = {
  create: 'activity.verb_created', created: 'activity.verb_created',
  update: 'activity.verb_updated', updated: 'activity.verb_updated', edit: 'activity.verb_updated',
  edited: 'activity.verb_updated', save: 'activity.verb_updated', saved: 'activity.verb_updated',
  set: 'activity.verb_updated',
  delete: 'activity.verb_deleted', deleted: 'activity.verb_deleted',
  add: 'activity.ev_verb.added', added: 'activity.ev_verb.added',
  remove: 'activity.ev_verb.removed', removed: 'activity.ev_verb.removed',
  change: 'activity.ev_verb.changed', changed: 'activity.ev_verb.changed',
  toggle: 'activity.ev_verb.changed', toggled: 'activity.ev_verb.changed',
  cancel: 'activity.ev_verb.cancelled', cancelled: 'activity.ev_verb.cancelled',
  rotate: 'activity.ev_verb.rotated', rotated: 'activity.ev_verb.rotated',
  requested: 'activity.ev_verb.requested',
  revoke: 'activity.ev_verb.revoked', revoked: 'activity.ev_verb.revoked',
  start: 'activity.ev_verb.started', started: 'activity.ev_verb.started',
  stop: 'activity.ev_verb.stopped', stopped: 'activity.ev_verb.stopped', halted: 'activity.ev_verb.stopped',
  ended: 'activity.ev_verb.ended',
  generate: 'activity.ev_verb.generated', generated: 'activity.ev_verb.generated', regenerated: 'activity.ev_verb.generated',
  import: 'activity.ev_verb.imported', imported: 'activity.ev_verb.imported',
  approve: 'activity.ev_verb.approved', approved: 'activity.ev_verb.approved',
  reject: 'activity.ev_verb.rejected', rejected: 'activity.ev_verb.rejected',
  verified: 'activity.ev_verb.verified',
  rename: 'activity.ev_verb.renamed', renamed: 'activity.ev_verb.renamed',
  linked: 'activity.ev_verb.linked',
  enable: 'activity.ev_verb.enabled', enabled: 'activity.ev_verb.enabled',
  disable: 'activity.ev_verb.disabled', disabled: 'activity.ev_verb.disabled',
  tested: 'activity.ev_verb.tested',
  refreshed: 'activity.ev_verb.refreshed',
  accepted: 'activity.ev_verb.accepted',
  installed: 'activity.ev_verb.installed', uninstalled: 'activity.ev_verb.uninstalled',
  submit: 'activity.ev_verb.submitted', submitted: 'activity.ev_verb.submitted',
  withdrawn: 'activity.ev_verb.withdrawn',
  publish: 'activity.ev_verb.published', published: 'activity.ev_verb.published',
  release: 'activity.ev_verb.published',
  restored: 'activity.ev_verb.restored',
  sent: 'activity.ev_verb.sent',
  paired: 'activity.ev_verb.paired',
  move: 'activity.ev_verb.moved', moved: 'activity.ev_verb.moved',
};

// What the event happened to. Names that already had a label keep it.
const AREA_KEYS = {
  content: 'activity.noun_content', device: 'activity.noun_device', layout: 'activity.noun_layout',
  widget: 'activity.noun_widget', schedule: 'activity.noun_schedule', wall: 'activity.noun_video_wall',
  video_wall: 'activity.noun_video_wall', automation_hook: 'activity.area.hook',
};
for (const a of ['data_source', 'playlist', 'slide_deck', 'alert_channel', 'cap_feed', 'member_group', 'experiment',
  'room', 'queue', 'curbside', 'request_form', 'request', 'social_feed', 'social_connection', 'bi_connection',
  'cloud_folder', 'site_cache', 'storage_profile', 'scim_token', 'invite', 'member', 'member_role', 'wifi_network',
  'zone_override', 'passkey', 'password', 'email', 'plugin', 'brand_kit', 'user', 'sessions', 'hook', 'templates',
  'workspace']) AREA_KEYS[a] = `activity.area.${a}`;

// A leading 'auth:', 'workspace:', 'org:' or 'automation:', or 'admin_', only says which part of the
// product logged the event, and is dropped when more is left ('workspace:invite_created').
const NAMESPACES = new Set(['auth', 'workspace', 'org', 'automation']);

const own = (o, k) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null);
function has(tr, key) { const s = tr(key); return typeof s === 'string' && s !== key ? s : null; }

/*
 * Who a row is shown as having done it. QA pass 8: an inbound hook call (the paging system raising a
 * Code Blue) is stored under the hook's creator, so the row stays theirs to see, but it read as if
 * that person had raised the alert. It is shown as an outside system, with who set the hook up.
 */
export function rowActor(item, tr) {
  const person = (item && (item.user_name || item.user_email)) || null;
  if (item && item.action === 'automation:hook_called') {
    return { actor: tr('activity.actor_outside_system'), note: person ? tr('activity.hook_set_up_by', { name: person }) : null };
  }
  return { actor: person || tr('activity.system'), note: null };
}

/** True for an action written by a named audit event, not by the HTTP request logger. */
export function isEventAction(action) {
  return typeof action === 'string' && !/^(POST|PUT|PATCH|DELETE|GET) \//.test(action);
}

/** 'data_source.create' -> "created data source", in the UI language. */
export function formatEvent(action, tr) {
  const raw = String(action || '');
  const norm = raw.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const whole = has(tr, `activity.ev.${norm}`);
  if (whole) return whole;
  let words = norm.split('_').filter(Boolean);
  const colon = raw.indexOf(':');
  const ns = colon > 0 && NAMESPACES.has(raw.slice(0, colon).toLowerCase());
  let dropped = null;
  if (words.length > 1 && (ns || words[0] === 'admin')) dropped = words.shift();
  let verbAt = -1;
  if (own(VERB_KEYS, words[words.length - 1])) verbAt = words.length - 1;
  else if (words.length > 1 && own(VERB_KEYS, words[0])) verbAt = 0;
  let nounWords = verbAt >= 0 ? words.filter((_, i) => i !== verbAt) : words;
  // 'org:renamed': the namespace was the only thing left to name.
  if (!nounWords.length && dropped) nounWords = [dropped];
  const nounId = nounWords.join('_');
  const noun = (own(AREA_KEYS, nounId) && has(tr, AREA_KEYS[nounId])) || nounWords.join(' ');
  if (verbAt < 0) return noun;
  const verb = has(tr, own(VERB_KEYS, words[verbAt])) || words[verbAt];
  return noun ? `${verb} ${noun}` : verb;
}

function valueText(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'object') {
    if (Array.isArray(v)) return v.map(valueText).filter((x) => x !== null).join(', ');
    return JSON.stringify(v);
  }
  return String(v);
}

/**
 * A row's details as "key: value" pairs. A JSON object becomes its non-empty fields ("type: table,
 * slug: menu_prices"); anything else is shown as it was written. Returns PLAIN TEXT: the caller
 * escapes it. Long values are cut so one row cannot fill the page.
 */
export function formatDetails(details) {
  if (details === null || details === undefined) return '';
  const s = String(details);
  const trimmed = s.trim();
  if (!trimmed.startsWith('{')) return s;
  let obj;
  try { obj = JSON.parse(trimmed); } catch (_) { return s; }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return s;
  const parts = [];
  for (const [k, v] of Object.entries(obj)) {
    let text = valueText(v);
    if (text === null) continue;
    if (text.length > 120) text = text.slice(0, 117) + '...';
    parts.push(`${k.replace(/_/g, ' ')}: ${text}`);
  }
  return parts.join(', ');
}
