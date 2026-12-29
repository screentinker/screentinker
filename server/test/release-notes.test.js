'use strict';

/*
 * The "What's new" notes — the ones a person reads, not the changelog.
 *
 * ⚠️ THE POINT OF THIS FILE IS THE FIRST TEST. Everything else here is shape-checking; the load
 * bearing assertion is that the version in VERSION has an entry. A notes file with no enforcement
 * is a notes file that is current for two releases and then silently a year out of date, and the
 * failure mode is invisible: the panel just stops appearing and nobody notices it stopped. Failing
 * the build is the only thing that keeps the release process honest, which is why RELEASING.md
 * step 1 says to write the bullets.
 *
 * ⚠️ AND WHY THE PROSE IS CHECKED AT ALL. These notes are read by an operator who wants to know
 * whether anything they do has changed. The standing temptation is to paste the changelog section
 * in, and the changelog is written for contributors — issue numbers, SQL, event-loop arguments.
 * The length and issue-reference assertions below are a floor under that, not style policing.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const VERSION = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'release-notes.json'), 'utf8'));
const releaseNotes = require('../lib/release-notes');

test('THE GUARD: the version being shipped has release notes', () => {
  const entry = raw.releases.find((r) => r.version === VERSION);
  assert.ok(
    entry,
    `VERSION is ${VERSION} and release-notes.json has no entry for it. Add 3-5 plain-language ` +
    `bullets (see RELEASING.md step 1) — without them the What's new panel silently stops ` +
    `appearing and an upgrade goes unannounced, which is the whole thing this file prevents.`
  );
  assert.ok(entry.notes.length >= 1, 'an entry with no notes is the same as no entry');
});

test('every entry has a version, an ISO date and notes', () => {
  assert.ok(Array.isArray(raw.releases) && raw.releases.length > 0, 'releases must be a non-empty array');
  for (const r of raw.releases) {
    assert.match(r.version, /^\d+\.\d+\.\d+(-[\w.]+)?$/, `bad version: ${r.version}`);
    assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/, `${r.version}: date must be YYYY-MM-DD`);
    assert.ok(Array.isArray(r.notes) && r.notes.length > 0, `${r.version}: needs at least one note`);
    for (const n of r.notes) {
      assert.equal(typeof n, 'string');
      assert.ok(n.trim().length > 0, `${r.version}: empty note`);
    }
  }
});

test('versions are unique and listed newest first', () => {
  const versions = raw.releases.map((r) => r.version);
  assert.equal(new Set(versions).size, versions.length, 'a version appears twice');

  const key = (v) => v.split('-')[0].split('.').map(Number);
  for (let i = 1; i < versions.length; i++) {
    const [aM, aMi, aP] = key(versions[i - 1]);
    const [bM, bMi, bP] = key(versions[i]);
    const newer = aM !== bM ? aM > bM : aMi !== bMi ? aMi > bMi : aP > bP;
    assert.ok(newer, `${versions[i - 1]} must sort above ${versions[i]} — the list renders in file order`);
  }
});

test('the notes read as product, not as a changelog', () => {
  for (const r of raw.releases) {
    for (const n of r.notes) {
      // A note nobody finishes reading is a note nobody read.
      assert.ok(n.length <= 300, `${r.version}: note is ${n.length} chars, keep it under 300:\n  ${n}`);
      // "#307", "(#142)" — an operator has no way to look these up and no reason to want to.
      assert.ok(!/#\d+/.test(n), `${r.version}: note references an issue number, which means nothing here:\n  ${n}`);
      // Backticks are the tell for a pasted code identifier or SQL fragment.
      assert.ok(!n.includes('`'), `${r.version}: note contains code formatting; write it in words:\n  ${n}`);
    }
    assert.ok(r.notes.length <= 8, `${r.version}: ${r.notes.length} notes is a changelog, not a summary`);
  }
});

test('the API payload carries the running version, its notes, and the history', () => {
  const p = releaseNotes.payload();
  assert.equal(p.version, VERSION);
  assert.ok(p.current, 'the running version resolves to an entry');
  assert.equal(p.current.version, VERSION);
  assert.equal(p.history.length, raw.releases.length, 'the full list is what Settings renders');
});

test('an unknown version yields null rather than the wrong notes', () => {
  // A fork, a dirty build, a version whose notes were forgotten. Showing the previous release's
  // notes under a new number would be worse than showing nothing: it is confidently wrong.
  assert.equal(releaseNotes.forVersion('0.0.0-nope'), null);
});

test('the panel is dismissed per VERSION, not once and forever', () => {
  // The behaviour that makes this a release-notes panel rather than a one-time tour. Pinned on the
  // source because it is a browser-storage decision with no server side to assert against.
  const src = fs.readFileSync(path.join(ROOT, 'frontend', 'js', 'components', 'whats-new.js'), 'utf8');
  assert.match(src, /localStorage\.setItem\(SEEN_KEY,\s*version\)/,
    'markSeen must store the version, not a boolean — otherwise the next release is never announced');
  assert.match(src, /seenVersion\(\)\s*===\s*version/,
    'isSeen must compare the stored version against the running one');
});

/* ------------------------------------------------------------------------------------------------
 * The optional fields for a release that is more than a list of changes: type, title, intro,
 * highlights, availability. Shape and limits live in lib/release-notes.js (validateEntry) and are
 * documented in RELEASING.md "Release notes (What's new) format". Every one is optional, so the
 * load-bearing check is the first: no entry written before they existed has to change.
 */

test('every entry validates against the full schema, old entries unchanged', () => {
  const problems = raw.releases.flatMap((r) => releaseNotes.validateEntry(r));
  assert.deepEqual(problems, [], `release-notes.json:\n  ${problems.join('\n  ')}`);
});

const base = () => ({ version: '9.9.9', date: '2026-12-24', notes: ['A plain note.'] });

test('a plain entry (version, date, notes) is valid with no optional field', () => {
  assert.deepEqual(releaseNotes.validateEntry(base()), []);
});

test('the example in RELEASING.md is a valid entry', () => {
  // The doc is what the next person copies, so it must not be the thing that fails their build.
  const doc = fs.readFileSync(path.join(ROOT, 'RELEASING.md'), 'utf8');
  const section = doc.split(/^## Release notes \(What's new\) format$/m)[1];
  assert.ok(section, 'RELEASING.md has the "Release notes (What\'s new) format" section');
  const block = section.match(/```json\n([\s\S]*?)\n```/);
  assert.ok(block, 'the section carries a json example');
  const example = JSON.parse(block[1]);
  assert.deepEqual(releaseNotes.validateEntry(example), []);
  for (const k of ['type', 'title', 'intro', 'highlights', 'availability']) assert.ok(k in example, `the example shows ${k}`);
});

test('every optional field, used fully, validates', () => {
  const e = {
    ...base(),
    type: 'community-gift',
    title: 'A gift for the community',
    intro: 'Two optional plugins for self-hosted servers. Settings > Plugins turns them on.',
    highlights: [
      { name: 'One', description: 'Does one thing.', link: 'https://example.com/docs/one' },
      { name: 'Two', description: 'Does another.', link: '/docs/plugins.md' },
      { name: 'Three', description: 'A route in the dashboard.', link: '#/settings' },
      { name: 'Four', description: 'No link at all.' },
    ],
    availability: 'Self-hosted and local installations only. Not enabled on ScreenTinker Cloud.',
  };
  assert.deepEqual(releaseNotes.validateEntry(e), []);
  for (const type of releaseNotes.RELEASE_TYPES) assert.deepEqual(releaseNotes.validateEntry({ ...base(), type }), [], type);
});

test('malformed optional fields are rejected with a reason', () => {
  const bad = {
    'unknown type': { type: 'gift' },
    'misspelled field': { highlight: [{ name: 'x', description: 'y' }] },
    'title too long': { title: 'x'.repeat(releaseNotes.LIMITS.title + 1) },
    'empty title': { title: '   ' },
    'title not a string': { title: 42 },
    'intro too long': { intro: 'x'.repeat(releaseNotes.LIMITS.intro + 1) },
    'intro with an issue number': { intro: 'Fixes #123.' },
    'intro with backticks': { intro: 'Set `PLUGINS_ENABLED`.' },
    'intro with markup': { intro: 'Now <b>bold</b>.' },
    'intro with a line break': { intro: 'One.\nTwo.' },
    'availability too long': { availability: 'x'.repeat(releaseNotes.LIMITS.availability + 1) },
    'empty highlights': { highlights: [] },
    'highlights not an array': { highlights: { name: 'x', description: 'y' } },
    'too many highlights': { highlights: Array.from({ length: releaseNotes.LIMITS.highlights + 1 }, (_, i) => ({ name: `n${i}`, description: 'd' })) },
    'highlight without a description': { highlights: [{ name: 'x' }] },
    'highlight without a name': { highlights: [{ description: 'y' }] },
    'highlight name too long': { highlights: [{ name: 'x'.repeat(releaseNotes.LIMITS.highlightName + 1), description: 'y' }] },
    'highlight with an unknown field': { highlights: [{ name: 'x', description: 'y', url: 'https://a.b' }] },
    'highlight description with an issue': { highlights: [{ name: 'x', description: 'See #77' }] },
    'http link': { highlights: [{ name: 'x', description: 'y', link: 'http://example.com' }] },
    'javascript link': { highlights: [{ name: 'x', description: 'y', link: 'javascript:alert(1)' }] },
    'protocol-relative link': { highlights: [{ name: 'x', description: 'y', link: '//evil.example' }] },
    'backslash link': { highlights: [{ name: 'x', description: 'y', link: '/\\evil.example' }] },
    'link with a space': { highlights: [{ name: 'x', description: 'y', link: 'https://a.b/c d' }] },
    'link with a quote': { highlights: [{ name: 'x', description: 'y', link: 'https://a.b/"onmouseover' }] },
    'note with markup': { notes: ['<script>x</script>'] },
    'no notes, highlights only': { notes: [], highlights: [{ name: 'x', description: 'y' }] },
  };
  for (const [why, patch] of Object.entries(bad)) {
    const errs = releaseNotes.validateEntry({ ...base(), ...patch });
    assert.ok(errs.length > 0, `should be rejected: ${why}`);
    for (const e of errs) assert.match(e, /^9\.9\.9: /, `errors name the version: ${e}`);
  }
  assert.deepEqual(releaseNotes.validateEntry(null), ['entry must be an object']);
});

test('the dashboard and the server agree on which links are allowed', async () => {
  // Two copies of one rule (the frontend cannot require a server module), held together here.
  const { pathToFileURL } = require('node:url');
  const prior = { localStorage: globalThis.localStorage, window: globalThis.window, navigator: globalThis.navigator };
  globalThis.localStorage = { getItem: () => 'en', setItem() {}, removeItem() {} };
  if (!prior.navigator) globalThis.navigator = { language: 'en-US', languages: ['en-US'] };
  globalThis.window = { localStorage: globalThis.localStorage };
  try {
    const { safeLink } = await import(pathToFileURL(path.join(ROOT, 'frontend', 'js', 'components', 'whats-new.js')).href);
    const samples = [
      'https://example.com', 'https://example.com/a?b=c#d', '/docs/x.md', '/', '#/settings', '#/plugins/x',
      'http://example.com', 'https://', '//evil', '/\\evil', 'javascript:alert(1)', 'data:text/html,x',
      'docs/x', '#top', 'https://a.b/c d', 'https://a.b/"x', "https://a.b/'x", 'https://a.b/<x>', '',
      'https://a.b/' + 'x'.repeat(250), 42, null, undefined,
    ];
    for (const s of samples) {
      assert.equal(!!safeLink(s), releaseNotes.isSafeLink(s), `disagree on ${JSON.stringify(s)}`);
    }
  } finally {
    for (const k of ['localStorage', 'window']) { if (prior[k] === undefined) delete globalThis[k]; else globalThis[k] = prior[k]; }
    if (!prior.navigator) delete globalThis.navigator;
  }
});

test('the API passes the optional fields through unchanged', () => {
  // Nothing on the server filters fields, so a dashboard gets exactly what the file says. Pinned on
  // the source: the loader keeps whole entries and payload() hands them out as they are.
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'release-notes.js'), 'utf8');
  assert.match(src, /releases = raw\.releases\.filter\(/, 'entries are filtered whole, not rebuilt field by field');
  for (const r of raw.releases) assert.deepEqual(releaseNotes.releases.find((x) => x.version === r.version), r);
});
