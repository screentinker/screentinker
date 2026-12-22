'use strict';

/*
 * The user-facing release notes, read from release-notes.json at the repo root.
 *
 * ⚠️ WHY A SEPARATE FILE FROM CHANGELOG.md, which already exists and already has a section per
 * version. Because the changelog is written for whoever touches the code next: it carries issue
 * numbers, SQL, and arguments about the event loop. Rendering that at an operator who wanted to
 * know whether anything they do has changed would be worse than showing them nothing at all. Two
 * audiences, two files; the shared discipline is that a release writes both.
 *
 * ⚠️ READ ONCE, AT LOAD. Same reasoning as version.js next door: the notes only change across a
 * deploy, and a deploy restarts the process. A missing or malformed file yields an empty list
 * rather than throwing — an install must never fail to boot over a cosmetic panel.
 */

const fs = require('fs');
const path = require('path');
const VERSION = require('../version');

/*
 * THE ENTRY SHAPE. version, date and notes are required and are all an older dashboard reads. The
 * rest is optional and exists for releases that are more than a list of changes (a security
 * release, a community gift): RELEASING.md "Release notes (What's new) format" is the reference.
 * The API passes every field through untouched; a dashboard that predates a field ignores it, which
 * is why notes stays required even when highlights carry most of the story.
 */
const RELEASE_TYPES = ['standard', 'security', 'community-gift'];
const LIMITS = Object.freeze({
  notes: 8, note: 300,
  title: 80, intro: 400, availability: 200,
  highlights: 4, highlightName: 60, highlightDescription: 240, link: 200,
});
const ENTRY_KEYS = new Set(['version', 'date', 'notes', 'type', 'title', 'intro', 'highlights', 'availability']);
const HIGHLIGHT_KEYS = new Set(['name', 'description', 'link']);

/**
 * A link a release note may carry: an https URL, a path on this server ("/docs/x", never "//host"),
 * or a dashboard route ("#/settings"). No whitespace, quotes, angle brackets or backslashes, since
 * a browser reads "/\host" as "//host". frontend/js/components/whats-new.js has the same check
 * (safeLink), and test/release-notes.test.js holds the two to the same answers.
 */
function isSafeLink(v) {
  return typeof v === 'string' && v.length <= LIMITS.link &&
    /^(https:\/\/[^\s<>"'`\\]+|\/(?!\/)[^\s<>"'`\\]*|#\/[^\s<>"'`\\]*)$/.test(v);
}

/** What is wrong with one piece of user-facing text, or null. Plain prose, read by an operator. */
function textProblem(label, v, max) {
  if (typeof v !== 'string') return `${label} must be a string`;
  if (!v.trim()) return `${label} is empty`;
  if (v.length > max) return `${label} is ${v.length} chars, keep it under ${max}`;
  // "#307", "(#142)": an operator has no way to look these up and no reason to want to.
  if (/#\d+/.test(v)) return `${label} references an issue number, which means nothing here`;
  // Backticks are the tell for a pasted code identifier or SQL fragment.
  if (v.includes('`')) return `${label} contains code formatting; write it in words`;
  // Rendered as text, so markup would show up literally. "Settings > AI" is fine; "<b>" is not.
  if (/<[a-z!/?]/i.test(v)) return `${label} contains markup; it is shown as plain text`;
  if (/[\r\n]/.test(v)) return `${label} contains a line break; it is shown as one paragraph`;
  return null;
}

/**
 * Every problem with one release entry, as readable strings; an empty list means valid. Used by
 * test/release-notes.test.js on the shipped file and on fixtures. NOT used to filter at load: an
 * entry the test would reject still beats an empty panel, and the test is what stops it shipping.
 */
function validateEntry(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return ['entry must be an object'];
  const v = typeof r.version === 'string' ? r.version : '(no version)';
  const errs = [];
  const add = (e) => { if (e) errs.push(`${v}: ${e}`); };

  for (const k of Object.keys(r)) if (!ENTRY_KEYS.has(k)) add(`unknown field "${k}"`);
  if (typeof r.version !== 'string' || !/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(r.version)) add('bad version');
  if (typeof r.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(r.date)) add('date must be YYYY-MM-DD');

  if (!Array.isArray(r.notes) || r.notes.length === 0) add('needs at least one note');
  else {
    if (r.notes.length > LIMITS.notes) add(`${r.notes.length} notes is a changelog, not a summary (max ${LIMITS.notes})`);
    r.notes.forEach((n, i) => add(textProblem(`note ${i + 1}`, n, LIMITS.note)));
  }

  if (r.type !== undefined && !RELEASE_TYPES.includes(r.type)) add(`type must be one of ${RELEASE_TYPES.join(', ')}`);
  if (r.title !== undefined) add(textProblem('title', r.title, LIMITS.title));
  if (r.intro !== undefined) add(textProblem('intro', r.intro, LIMITS.intro));
  if (r.availability !== undefined) add(textProblem('availability', r.availability, LIMITS.availability));

  if (r.highlights !== undefined) {
    if (!Array.isArray(r.highlights) || r.highlights.length === 0) add('highlights must be a non-empty array (or left out)');
    else {
      if (r.highlights.length > LIMITS.highlights) add(`${r.highlights.length} highlights, keep it to ${LIMITS.highlights}`);
      r.highlights.forEach((h, i) => {
        const label = `highlight ${i + 1}`;
        if (!h || typeof h !== 'object' || Array.isArray(h)) { add(`${label} must be an object`); return; }
        for (const k of Object.keys(h)) if (!HIGHLIGHT_KEYS.has(k)) add(`${label}: unknown field "${k}"`);
        add(textProblem(`${label} name`, h.name, LIMITS.highlightName));
        add(textProblem(`${label} description`, h.description, LIMITS.highlightDescription));
        if (h.link !== undefined && !isSafeLink(h.link)) add(`${label} link must be https://..., /path or #/route`);
      });
    }
  }
  return errs;
}

/**
 * @typedef {{name: string, description: string, link?: string}} Highlight
 * @typedef {{version: string, date: string, notes: string[], type?: string, title?: string,
 *            intro?: string, highlights?: Highlight[], availability?: string}} ReleaseEntry
 */
/** @type {ReleaseEntry[]} */
let releases = [];
try {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'release-notes.json'), 'utf8'));
  if (Array.isArray(raw.releases)) {
    releases = raw.releases.filter(
      (r) => r && typeof r.version === 'string' && Array.isArray(r.notes) && r.notes.length > 0
    );
  }
} catch (e) {
  console.warn(`[release-notes] not loaded (${e && e.message}) — the What's new panel will stay hidden`);
}

/** The entry for a version, or null when it has none (a dev build, a fork, a forgotten release). */
function forVersion(version = VERSION) {
  return releases.find((r) => r.version === version) || null;
}

/**
 * What the API hands the client: the running version, its notes if any, and the history for the
 * full list under Settings. One request, because the panel needs all three and a dashboard should
 * not pay for three round trips to decide whether to show a box.
 */
function payload() {
  return {
    version: VERSION,
    current: forVersion(),
    history: releases,
  };
}

module.exports = { releases, forVersion, payload, validateEntry, isSafeLink, RELEASE_TYPES, LIMITS };
