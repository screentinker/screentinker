/*
 * The sidebar's "Plugins" group (#945): one link per plugin dashboard page this person may open.
 *
 * ⚠️ ABSENT, NOT HIDDEN, WHEN PLUGINS ARE OFF (P1). The group is not in index.html; it is built here
 * only when /me says `plugin_pages: true`, which the server sends only with PLUGINS_ENABLED set. With
 * plugins off there is no group in the document and /api/plugin-pages is never asked.
 *
 * ⚠️ PLUGIN-SUPPLIED TEXT IS TEXT. A page title comes from a plugin's manifest, so it is set with
 * textContent, never markup. The icon is a NAME the server checked against a fixed set, drawn from
 * the path data below; nothing from the manifest becomes SVG or HTML. Keep the names in step with
 * PAGE_ICONS in server/lib/plugins/dashboard-pages.js (a test compares them).
 *
 * Which links show is decided by the server (role-filtered there, not here). components/nav-groups.js
 * picks the group up when it is inserted: collapse, active-link opening and hiding work as for the
 * built-in groups.
 */

import { api } from '../api.js';
import { t } from '../i18n.js';
import { selectedRemoteOrg } from './workspace-switcher.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export const PLUGIN_ICONS = {
  puzzle: [['path', { d: 'M10 3a2 2 0 0 1 4 0v2h4v4h-1a2 2 0 0 0 0 4h1v6H6v-6h1a2 2 0 0 0 0-4H6V5h4z' }]],
  wrench: [['path', { d: 'M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z' }]],
  chart: [['path', { d: 'M3 3v18h18' }], ['path', { d: 'M7 15l4-4 3 3 5-6' }]],
  table: [['rect', { x: '3', y: '4', width: '18', height: '16', rx: '2' }], ['path', { d: 'M3 10h18M9 4v16' }]],
  list: [['path', { d: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01' }]],
  calendar: [['rect', { x: '3', y: '5', width: '18', height: '16', rx: '2' }], ['path', { d: 'M16 3v4M8 3v4M3 11h18' }]],
  clock: [['circle', { cx: '12', cy: '12', r: '9' }], ['path', { d: 'M12 7v5l3 3' }]],
  bell: [['path', { d: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9' }], ['path', { d: 'M13.7 21a2 2 0 0 1-3.4 0' }]],
  map: [['path', { d: 'M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z' }], ['path', { d: 'M9 4v14M15 6v14' }]],
  users: [['circle', { cx: '9', cy: '7', r: '4' }], ['path', { d: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8' }]],
  settings: [['path', { d: 'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6' }]],
  file: [['path', { d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' }], ['path', { d: 'M14 2v6h6' }]],
  link: [['path', { d: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7' }]],
  box: [['path', { d: 'M21 8 12 3 3 8v8l9 5 9-5z' }], ['path', { d: 'M3 8l9 5 9-5M12 13v8' }]],
  terminal: [['path', { d: 'M4 17l6-6-6-6M12 19h8' }]],
  star: [['path', { d: 'M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z' }]],
};

/** An <svg> for a validated icon name; an unknown name draws the default. Built node by node. */
export function pluginIcon(name, size = 18) {
  const spec = Object.prototype.hasOwnProperty.call(PLUGIN_ICONS, name) ? PLUGIN_ICONS[name] : PLUGIN_ICONS.puzzle;
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [k, v] of Object.entries({ width: String(size), height: String(size), viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'aria-hidden': 'true' })) {
    svg.setAttribute(k, v);
  }
  for (const [tag, attrs] of spec) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.appendChild(el);
  }
  return svg;
}

/** True when this server has plugin dashboard pages switched on (the /me flag; absent when off). */
export function pluginPagesEnabled(user) {
  return !!user && user.plugin_pages === true;
}

let pagesPromise = null;
/**
 * The server's role-filtered page list, asked once per page load (fresh = ask again, e.g. after /me
 * refreshed and a role may have changed). Never throws.
 */
export function getPluginPages(fresh = false) {
  if (!pagesPromise || fresh) {
    pagesPromise = api.get('/plugin-pages')
      .then((r) => ({ role: r && typeof r.role === 'string' ? r.role : null, pages: r && Array.isArray(r.pages) ? r.pages : [] }))
      .catch(() => ({ role: null, pages: [] }));
  }
  return pagesPromise;
}

function chevron() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [k, v] of Object.entries({ class: 'nav-group-chevron', width: '14', height: '14', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2' })) svg.setAttribute(k, v);
  const pl = document.createElementNS(SVG_NS, 'polyline');
  pl.setAttribute('points', '6 9 12 15 18 9');
  svg.appendChild(pl);
  return svg;
}

/** The group element for a page list. Exported for the test; every plugin string goes in as text. */
export function buildPluginGroup(pages) {
  const group = document.createElement('li');
  group.className = 'nav-group';
  group.dataset.group = 'plugins';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'nav-group-toggle';
  btn.setAttribute('aria-expanded', 'true');
  btn.setAttribute('aria-controls', 'navGroup-plugins');
  const label = document.createElement('span');
  label.className = 'nav-group-label';
  label.textContent = t('nav.group.plugins');
  const badge = document.createElement('span');
  badge.className = 'nav-group-badge';
  badge.hidden = true;
  btn.append(label, badge, chevron());
  const ul = document.createElement('ul');
  ul.className = 'nav-group-items';
  ul.id = 'navGroup-plugins';
  for (const p of pages) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.className = 'nav-link';
    a.href = `#/plugins/${encodeURIComponent(p.plugin_id)}/${encodeURIComponent(p.id)}`;
    a.dataset.view = `plugin:${p.plugin_id}/${p.id}`;
    const span = document.createElement('span');
    span.textContent = p.title;
    a.append(pluginIcon(p.icon), span);
    a.title = p.plugin_name ? `${p.title} (${p.plugin_name})` : p.title;
    if (window.location.hash === a.getAttribute('href')) a.classList.add('active');
    li.appendChild(a);
    ul.appendChild(li);
  }
  group.append(btn, ul);
  return group;
}

/**
 * Add, update or remove the Plugins group. Called with the cached user on every route and after /me;
 * the page list itself is asked once per page load.
 */
export async function syncPluginNav(user) {
  const nav = document.querySelector('.nav-links');
  if (!nav) return;
  const existing = nav.querySelector(':scope > .nav-group[data-group="plugins"]');
  // A remote organization (mesh) has no plugin pages here: the pages belong to THIS server.
  if (!pluginPagesEnabled(user) || selectedRemoteOrg()) { if (existing) existing.remove(); return; }
  const { pages } = await getPluginPages();
  const sig = JSON.stringify(pages.map((p) => [p.plugin_id, p.id, p.title, p.icon, p.plugin_name]));
  const current = nav.querySelector(':scope > .nav-group[data-group="plugins"]');
  if (!pages.length) { if (current) current.remove(); return; }
  if (current && current.dataset.sig === sig) return;
  const group = buildPluginGroup(pages);
  group.dataset.sig = sig;
  // Before Platform (instance-wide admin stays last), else at the end.
  const platform = nav.querySelector(':scope > .nav-group[data-group="platform"]');
  if (current) current.replaceWith(group);
  else if (platform) nav.insertBefore(group, platform);
  else nav.appendChild(group);
}
