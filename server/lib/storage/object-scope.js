'use strict';

/*
 * WHICH OBJECTS OF A PROFILE A CALLER MAY LIST AND IMPORT.
 *
 * ⚠️ BEING ALLOWED TO USE A PROFILE IS NOT OWNING WHAT IS IN IT. Every organization without storage
 * of its own writes to the instance profile, so one bucket holds many tenants' media side by side.
 * Browse and import used to ask only "may this organization use the profile?", and answered yes for
 * the whole bucket. This file is the one place that says whose object a key is.
 *
 * Ownership is read from the key ScreenTinker itself writes, st/<organization>/<workspace>/...
 * (lib/storage/index.js keys), compared with the organization and workspace of the SESSION
 * (resolveTenancy). A key, prefix, bucket or id in the request never establishes it.
 *
 *   who                       managed media, on ANY profile      other files in the bucket
 *   platform admin            everything (they run the server)   everything
 *   organization owner/admin  st/<their org>/                    on their organization's profiles
 *   workspace admin (when     st/<their org>/<their ws>/         on profiles their workspace may use
 *   the organization allows
 *   workspace storage)
 *
 * The kind of profile decides about the OTHER files only: an organization's own profile (shared, or
 * one workspace's) is how somebody shares a bucket of ordinary files on purpose. On the instance
 * profile they are the operator's. Managed media is never shared by a profile: two profiles can name
 * one bucket, and a workspace's own profile does not make a sibling workspace's media its own.
 *
 * Media whose owner is not the caller's CURRENT organization belongs to nobody the caller can speak
 * for: st/_/ (a row written without an organization), an organization that was deleted or lives on
 * another server, a file directly in st/. It stays where it is; a platform admin can import it.
 * A deleted workspace's media is still its organization's, so the organization's admin reaches it.
 *
 * Callers answer a key outside the scope exactly as a key that does not exist, before the bucket is
 * asked anything.
 */

const { db } = require('../../db/database');
const secretbox = require('../secretbox');
const { StorageRefusedError } = require('./errors');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/*
 * Every place in a key (or in a folder, a string ending in '/') that is ScreenTinker's namespace, as
 * { org, ws }; undefined where the key ends before it. At the start of the key st/ is always ours. A
 * profile with a shorter prefix than another one on the same bucket sees that one's st/ further down;
 * there it counts when what follows is an organization ('_', the shape of an id, or one that exists),
 * so a customer's own folder "photos/st/2024/" stays an ordinary folder.
 */
function managedParts(key) {
  const seg = String(key).split('/');
  const last = seg.pop();                       // the file name, or '' for a folder
  const out = [];
  seg.forEach((name, i) => {
    if (name !== 'st') return;
    const org = seg[i + 1], ws = seg[i + 2];
    if (i === 0 || org === '_' || UUID_RE.test(org || '') || (org && db.prepare('SELECT 1 FROM organizations WHERE id = ?').get(org))) out.push({ org, ws, file: last !== '' });
  });
  return out;
}

/**
 * @param {object} profile a resolved storage profile the caller may use
 * @param {{ isPlatformAdmin?: boolean, orgAdmin?: boolean, orgId?: string, workspaceId?: string }} who
 *        from the session, never from the request
 * @returns {{ root: string, allows(key: string): boolean, clamp(prefix: string): string|null }}
 *   root    the folder everything the caller may see is in ('' = the whole profile)
 *   allows  may the caller see this key, or this folder (a string ending in '/')?
 *   clamp   the prefix to list for a requested one, or null when nothing under it is the caller's
 */
function scopeFor(profile, { isPlatformAdmin = false, orgAdmin = false, orgId = null, workspaceId = null } = {}) {
  if (isPlatformAdmin) return { root: '', allows: () => true, clamp: (p) => p };

  if (profile.org_id == null) {
    const root = !orgId ? null : orgAdmin ? `st/${orgId}/` : workspaceId ? `st/${orgId}/${workspaceId}/` : null;
    if (!root) return { root: '', allows: () => false, clamp: () => null };
    return {
      root,
      allows: (key) => String(key).startsWith(root),
      // A folder above the root opens the root: the browser starts at '' and "up" ends there.
      clamp: (p) => (root.startsWith(p) ? root : p.startsWith(root) ? p : null),
    };
  }

  const mine = ({ org, ws, file }) => {
    if (org === undefined) return !file;                     // the folder st/ opens; a file in it is nobody's
    if (!orgId || org !== orgId) return false;
    if (orgAdmin) return true;
    return ws === undefined ? !file : !!workspaceId && ws === workspaceId;
  };
  const allows = (key) => managedParts(key).every(mine);
  return { root: '', allows, clamp: (p) => (allows(p.slice(0, p.lastIndexOf('/') + 1)) ? p : null) };
}

/*
 * The page token a listing returns is the provider's own continuation state, which can name the next
 * key and is a second way to say where to continue. So the caller gets it sealed (lib/secretbox)
 * together with the profile, folder and scope it was made for, and it opens only for those.
 */
const bound = (profile, prefix, scope, who) => [profile.id, prefix, scope.root, who.orgId || '', who.workspaceId || '', who.isPlatformAdmin ? 'p' : who.orgAdmin ? 'o' : 'w'];

function sealCursor(cursor, profile, prefix, scope, who) {
  return cursor ? secretbox.encrypt(JSON.stringify([cursor, ...bound(profile, prefix, scope, who)])) : null;
}

function openCursor(sealed, profile, prefix, scope, who) {
  if (!sealed) return null;
  try {
    const [cursor, ...forWhat] = JSON.parse(secretbox.decrypt(String(sealed)));
    if (JSON.stringify(forWhat) === JSON.stringify(bound(profile, prefix, scope, who))) return cursor;
  } catch (_) { /* not one of ours */ }
  throw Object.assign(new StorageRefusedError('That page is no longer available. Open the folder again.'), { status: 400 });
}

module.exports = { scopeFor, sealCursor, openCursor };
