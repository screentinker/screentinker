#!/usr/bin/env node
'use strict';

/*
 * The security gate: one command, the same locally, on a pull request and before a release.
 *
 *   npm run security:gate                        everything below
 *   npm run security:gate -- --expect-sha <sha>  and refuse to judge any other revision, or one with a file changed or added
 *   npm run security:gate -- --require-base      and fail when there is no earlier revision to compare with (CI)
 *   npm run security:gate -- --out result.json   and write down what was judged
 *   npm run security:gate -- --area storage      one area only: for working on it, never a pass of the gate
 *   npm run security:gate -- --record-counts     raise the recorded test counts (they are never lowered here)
 *
 * GATE_BASE_REF is the revision to compare with: what is being merged into, or for a release the one before
 * (.github/workflows/security-checks.yml picks it).
 *
 * 1. The static scan (scripts/security-scan.js) finds nothing new, and test/security-baseline.json has not
 *    grown since GATE_BASE_REF.
 * 2. Every suite in test/security-gate.json exists, runs, passes, skips nothing and has at least as many
 *    tests as recorded. A file that is missing, empty or skipped is a failure, not a pass: that is the
 *    difference between "the suite is green" and "the check happened".
 * 3. The manifest asks for no less than it did at GATE_BASE_REF: a suite or an area gone, or a lower
 *    count, fails unless it is written down in "reductions". Written down, it passes and is listed as something a
 *    reviewer must look at, like every new exception.
 * 4. Every exception in the manifest is complete and has not passed its review date.
 *
 * What belongs in the manifest and how an exception is made: docs/security-gate.md.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const MANIFEST = path.join(ROOT, 'test', 'security-gate.json');
/* The areas there must be. Taking one out is an edit here as well as in the manifest. */
const AREAS = ['scan', 'rendering', 'authorization', 'scoped-roles', 'tenancy', 'approval', 'isolation', 'sessions', 'outbound', 'hardening'];
const EXCEPTION_FIELDS = ['suite', 'test', 'reason', 'scope', 'reviewer', 'covered_by', 'review_by'];

const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).trim();

/** A day that exists: 2027-02-30 does not. */
function realDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** What is wrong with the manifest itself. */
function checkManifest(manifest, { root = ROOT, today = new Date().toISOString().slice(0, 10), areas = [] } = {}) {
  const problems = [];
  const seen = new Set();
  if (!Array.isArray(manifest.areas) || !manifest.areas.length) return ['the manifest lists no areas'];
  for (const a of manifest.areas) {
    const suites = Object.entries(a.suites || {});
    if (!a.id || !a.what || !Array.isArray(a.asvs) || !a.asvs.length) problems.push(`area ${a.id || '?'}: needs id, what and asvs`);
    if (!suites.length) problems.push(`area ${a.id}: no suites`);
    for (const [file, min] of suites) {
      if (seen.has(file)) problems.push(`${file}: listed twice`);
      seen.add(file);
      if (!Number.isInteger(min) || min < 1) problems.push(`${file}: the recorded test count must be at least 1`);
      if (!fs.existsSync(path.join(root, 'test', file))) problems.push(`${file}: required and missing`);
    }
  }
  for (const id of areas) if (!manifest.areas.some((a) => a.id === id)) problems.push(`area ${id}: required and missing`);
  for (const [i, x] of (manifest.reductions || []).entries()) {
    if (typeof x.what !== 'string' || !x.what || !Number.isInteger(x.to) || x.to < 0 || typeof x.reason !== 'string' || !x.reason.trim()) problems.push(`reduction ${i + 1}: needs what (a suite, or "area <id>"), to (the new count, 0 for gone) and reason`);
  }
  for (const [i, x] of (manifest.exceptions || []).entries()) {
    const missing = EXCEPTION_FIELDS.filter((f) => typeof x[f] !== 'string' || !x[f].trim());
    if (missing.length) problems.push(`exception ${i + 1}: needs ${missing.join(', ')}`);
    else {
      if (!realDate(x.review_by)) problems.push(`exception for ${x.suite} "${x.test}": review_by ${x.review_by} is not a date (YYYY-MM-DD)`);
      else if (x.review_by < today) problems.push(`exception for ${x.suite} "${x.test}": its review date ${x.review_by} has passed`);
      if (!seen.has(x.suite)) problems.push(`exception for ${x.suite}: not a required suite`);
      if (!seen.has(x.covered_by) || x.covered_by === x.suite) problems.push(`exception for ${x.suite}: covered_by must be another required suite`);
    }
  }
  return problems;
}

/** Judge the finished tests against the manifest. `events` are the reporter's lines. */
function judge(manifest, events, { exitCode = 0, only = null } = {}) {
  const problems = [], counts = {};
  const allowed = new Set((manifest.exceptions || []).map((x) => `${x.suite}|${x.test}`));
  const byFile = new Map();
  for (const e of events) {
    // `node --test` reports a file with no tests, or one that crashed, as one test named after the file.
    const whole = !!e.file && (e.name === e.file || path.resolve(ROOT, e.name) === e.file || path.basename(e.name) === path.basename(e.file));
    const k = path.basename(e.file || e.name || '');
    if (!byFile.has(k)) byFile.set(k, []);
    byFile.get(k).push({ ...e, whole });
  }
  for (const a of manifest.areas) {
    if (only && a.id !== only) continue;
    for (const [file, min] of Object.entries(a.suites)) {
      const got = byFile.get(file) || [];
      const failed = got.filter((e) => !e.ok);
      const skipped = got.filter((e) => e.ok && !e.whole && (e.skip !== null || e.todo !== null));
      const ran = got.filter((e) => e.ok && !e.whole && e.skip === null && e.todo === null).length;
      const excused = skipped.filter((e) => allowed.has(`${file}|${e.name}`));
      counts[file] = ran;
      for (const e of failed) problems.push(`${file}: failed: ${e.whole ? 'the file itself (it crashed or timed out)' : e.name}`);
      for (const e of skipped) if (!excused.includes(e)) problems.push(`${file}: skipped: ${e.name}${typeof e.skip === 'string' && e.skip ? ` (${e.skip})` : ''}`);
      if (!ran) problems.push(`${file}: no test ran`);
      else if (ran + excused.length < min && !failed.length) problems.push(`${file}: ${ran} tests ran, ${min} are recorded`);
    }
  }
  if (exitCode !== 0 && !problems.length) problems.push(`the test run ended with ${exitCode === null ? 'a signal' : `exit code ${exitCode}`}`);
  return { problems, counts };
}

/** Entries of the scanner's baseline that are new or larger than in `before`. */
function baselineGrowth(before, after) {
  const b = (before && before.entries) || {}, a = (after && after.entries) || {};
  return Object.keys(a).filter((k) => a[k] > (b[k] || 0));
}

/**
 * What this manifest no longer asks for, against an earlier one. `problems` are the losses nobody wrote down;
 * `review` is what a person must look at even though the gate lets it pass. Moving a suite to another area is no loss.
 */
function manifestChanges(before, after) {
  const problems = [], review = [];
  const counts = (m) => Object.assign({}, ...m.areas.map((a) => a.suites));
  const was = counts(before), is = counts(after);
  const lost = [
    ...before.areas.filter((a) => !after.areas.some((b) => b.id === a.id)).map((a) => ({ what: `area ${a.id}`, to: 0, text: `area ${a.id} is gone` })),
    ...Object.keys(was).filter((f) => (is[f] || 0) < was[f]).map((f) => ({ what: f, to: is[f] || 0, text: is[f] ? `${f}: ${was[f]} tests were required, now ${is[f]}` : `${f}: no longer required (${was[f]} tests)` })),
  ];
  for (const l of lost) {
    const said = (after.reductions || []).find((x) => x.what === l.what && x.to === l.to);
    if (said) review.push(`${l.text}. Reason given: ${said.reason}`);
    else problems.push(`${l.text}; put it back, or write it down in "reductions" for a reviewer`);
  }
  const key = (x) => EXCEPTION_FIELDS.map((f) => x[f]).join('|');
  const known = new Set((before.exceptions || []).map(key));
  for (const x of after.exceptions || []) if (!known.has(key(x))) review.push(`new exception: ${x.suite} "${x.test}" until ${x.review_by}. Reason given: ${x.reason}`);
  return { problems, review };
}

/** A file as it was at a revision: its text, or null when that revision has no such file. Throws when there is no such revision. */
function fileAt(ref, file) {
  const sha = git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
  const p = git('rev-parse', '--show-prefix') + file;
  return git('ls-tree', '--name-only', '--full-tree', sha, '--', p) ? git('show', `${sha}:${p}`) : null;
}

/** Compare with the earlier revision. */
function againstBase(ref, manifest, baseline) {
  const problems = [], review = [];
  try {
    const m = fileAt(ref, 'test/security-gate.json');
    if (m === null) review.push(`${ref.slice(0, 12)} has no gate manifest, so this one is the first: there is nothing to compare it with, and a person must read it whole`);
    else { const c = manifestChanges(JSON.parse(m), manifest); problems.push(...c.problems.map((p) => 'manifest: ' + p)); review.push(...c.review); }
    const b = fileAt(ref, 'test/security-baseline.json');
    if (b === null) problems.push(`scan: ${ref} has no baseline, so growth cannot be ruled out`);
    else for (const k of baselineGrowth(JSON.parse(b), baseline)) problems.push(`scan: the baseline grew: ${k.slice(0, 160)}`);
  } catch { problems.push(`cannot read ${ref || 'the earlier revision'}, so nothing can be compared with it`); }
  return { problems, review };
}

function scanProblems() {
  const scan = require('./security-scan');
  const findings = scan.scanAll();
  const base = scan.loadBaseline();
  const { added, stale } = scan.compare(findings, base);
  const problems = added.map((f) => `scan: new finding\n${scan.format(f)}`);
  if (stale.length) problems.push(`scan: ${stale.length} baseline entries no longer occur; remove them with scripts/security-scan.js --update-baseline`);
  return { problems, findings: findings.length, baseline: base };
}

function main(argv) {
  const opt = (name) => { const i = argv.indexOf(name); return i < 0 ? null : argv[i + 1] || ''; };
  const only = opt('--area');
  const started = Date.now();
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  const problems = checkManifest(manifest, { areas: AREAS }), review = [];
  const baseRef = process.env.GATE_BASE_REF || '';
  if (!baseRef && argv.includes('--require-base')) problems.push('there is no earlier revision to compare with (GATE_BASE_REF is empty)');
  let sha = null, clean = null;
  try { sha = git('rev-parse', 'HEAD'); clean = git('status', '--porcelain', '--untracked-files=all', '--', ':/') === ''; } catch { /* a source archive */ }
  const expect = opt('--expect-sha');
  if (expect !== null) {
    if (!/^[0-9a-f]{40}$/.test(expect) || expect !== sha) problems.push(`this checkout is ${sha || 'not a git checkout'}, not ${expect || 'a full commit id'}`);
    else if (!clean) problems.push('this checkout has changes that are not in the commit');
  }
  if (only && !manifest.areas.some((a) => a.id === only)) problems.push(`no area "${only}"; there are ${manifest.areas.map((a) => a.id).join(', ')}`);

  let counts = {}, scanned = 0;
  if (!problems.length) {
    const scan = scanProblems();
    problems.push(...scan.problems);
    if (baseRef) { const c = againstBase(baseRef, manifest, scan.baseline); problems.push(...c.problems); review.push(...c.review); }
    scanned = scan.findings;
    const files = manifest.areas.filter((a) => !only || a.id === only).flatMap((a) => Object.keys(a.suites));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-gate-'));
    const log = path.join(dir, 'events.jsonl');
    try {
      const run = spawnSync(process.execPath, ['--test', `--test-concurrency=${process.env.GATE_CONCURRENCY || 2}`, '--test-timeout=600000',
        '--test-reporter=dot', '--test-reporter-destination=stdout',
        `--test-reporter=${path.join(__dirname, 'security-gate-reporter.mjs')}`, `--test-reporter-destination=${log}`,
        ...files.map((f) => path.join('test', f))], { cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit'] });
      const lines = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
      const v = judge(manifest, lines, { exitCode: run.status, only });
      problems.push(...v.problems);
      counts = v.counts;
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }

  if (argv.includes('--record-counts') && !problems.length) {
    for (const a of manifest.areas) for (const f of Object.keys(a.suites)) if (counts[f] > a.suites[f]) a.suites[f] = counts[f];
    fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
  }
  const tests = Object.values(counts).reduce((n, c) => n + c, 0);
  const result = {
    result: problems.length ? 'fail' : only ? 'partial' : 'pass', sha, clean, node: process.version, sqlite: process.env.ST_SQLITE_DRIVER || 'default',
    suites: Object.keys(counts).length, tests, known_findings: scanned, exceptions: (manifest.exceptions || []).length, compared_with: baseRef || null, review, finished_at: new Date().toISOString(), problems,
  };
  if (opt('--out')) fs.writeFileSync(opt('--out'), JSON.stringify(result, null, 2) + '\n');
  console.log('');
  for (const p of problems) console.log(`  x ${p}`);
  for (const r of review) console.log(`  ! FOR A REVIEWER: ${r}`);
  if (process.env.GITHUB_ACTIONS === 'true') for (const r of review) console.log(`::warning title=Security gate, for a reviewer::${r.replace(/%/g, '%25').replace(/\r?\n/g, ' ')}`);
  console.log(`\nSecurity gate: ${result.result.toUpperCase()}  ${result.suites} suites, ${tests} tests, ${problems.length} problem(s), ${Math.round((Date.now() - started) / 1000)} s`);
  console.log(`  ${sha || 'no commit'}${clean === false ? ' plus uncommitted changes' : ''}, Node ${process.version}`);
  console.log(baseRef ? `  Compared with ${baseRef}` : '  Compared with no earlier revision (set GATE_BASE_REF)');
  if (only) console.log('  One area only. Run it without --area before merging.');
  return problems.length ? 1 : 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { checkManifest, judge, baselineGrowth, manifestChanges, AREAS, EXCEPTION_FIELDS, MANIFEST };
