#!/usr/bin/env node
'use strict';

/*
 * #1192 scoped roles: list every HTTP handler that reads or writes a resource a scoped role would
 * limit (content, content folders, playlists, playlist items, library folders, slide decks), so the
 * path inventory in docs/scoped-roles.md can be refreshed against the current tree instead of trusted.
 *
 *   node scripts/scope-inventory.js            handlers, one per line: file:line, method, path, what it touches
 *   node scripts/scope-inventory.js --mounts   also every API mount (config/api-surface.js)
 *   node scripts/scope-inventory.js --summary  handler counts per file
 *
 * Static and read only: it reads source files and prints. It does not load the server or the database.
 * A handler is listed when its body names one of the tables below in SQL, or one of the id fields or
 * access helpers. That is a superset by design (a false positive costs a line in the doc; a false
 * negative is a path nobody checks), but it cannot see a handler that reaches these tables only
 * through a lib function, so the doc lists those by hand.
 *
 * test/scoped-roles-classification.test.js requires this file: every handler it lists must resolve to
 * a classified router (lib/resource-scope.js ROUTERS, APP_ROUTES), and every handler of a scope-aware
 * router must be in that test's table, whether or not this listing flags it.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TABLES = ['content', 'playlists', 'playlist_items', 'content_folders', 'library_folders', 'library_folder_items', 'slide_decks'];
const IDS = ['content_id', 'playlist_id', 'child_playlist_id', 'folder_id', 'upload_folder_id'];
const HELPERS = ['checkContentRead', 'checkContentWrite', 'contentWritable', 'contentVisible', 'loadPlaylistAccess',
  'requirePlaylistRead', 'requirePlaylistWrite', 'requirePlaylistAssign', 'accessibleFolder', 'folderInWorkspace'];

const SQL_RX = new RegExp(`\\b(?:FROM|JOIN|UPDATE|INTO)\\s+(${TABLES.join('|')})\\b`, 'g');
const WORD_RX = new RegExp(`\\b(${IDS.concat(HELPERS).join('|')})\\b`, 'g');
const ROUTE_RX = /^\s*(router|app|r)\.(get|post|put|patch|delete|all|head)\(\s*(['"`])([^'"`]*)\3/;

/* Every route handler in a file: { line, method, route, body, hits }. `hits` is what it touches (maybe empty). */
function allHandlers(file) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const starts = [];
  lines.forEach((line, i) => {
    const m = line.match(ROUTE_RX);
    if (m) starts.push({ i, method: m[2].toUpperCase(), route: m[4] });
  });
  const out = [];
  starts.forEach((s, k) => {
    const end = k + 1 < starts.length ? starts[k + 1].i : lines.length;
    const body = lines.slice(s.i, end).join('\n');
    const hits = new Set();
    for (const m of body.matchAll(SQL_RX)) hits.add(m[1]);
    for (const m of body.matchAll(WORD_RX)) hits.add(m[1]);
    out.push({ line: s.i + 1, method: s.method, route: s.route, body, hits: [...hits].sort() });
  });
  return out;
}

/* The handlers that touch a scoped resource. */
function handlersIn(file) { return allHandlers(file).filter((h) => h.hits.length); }

/* Every flagged handler of every route file and server.js: { file (relative to server/), line, method, route, hits }. */
function inventory() {
  const files = fs.readdirSync(path.join(ROOT, 'routes')).filter((n) => n.endsWith('.js')).sort()
    .map((n) => path.join('routes', n));
  files.push('server.js');
  const all = [];
  for (const rel of files) for (const h of handlersIn(path.join(ROOT, rel))) all.push({ file: rel, line: h.line, method: h.method, route: h.route, hits: h.hits });
  return all;
}

function main(argv) {
  const all = inventory();

  if (argv.includes('--summary')) {
    const byFile = new Map();
    for (const h of all) byFile.set(h.file, (byFile.get(h.file) || 0) + 1);
    for (const [f, n] of [...byFile].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) console.log(`${String(n).padStart(4)}  ${f}`);
    console.log(`${String(all.length).padStart(4)}  handlers in ${byFile.size} files`);
    return;
  }
  for (const h of all) console.log(`server/${h.file}:${h.line}\t${h.method} ${h.route}\t${h.hits.join(',')}`);
  if (argv.includes('--mounts')) {
    const surface = require('../config/api-surface');
    for (const [list, routers] of Object.entries(surface)) {
      if (!Array.isArray(routers)) continue;
      for (const r of routers) console.log(`mount\t${list}\t${r.path}${r.tenancy ? '\ttenancy' : ''}`);
    }
  }
}

if (require.main === module) main(process.argv.slice(2));
module.exports = { ROOT, allHandlers, handlersIn, inventory };
