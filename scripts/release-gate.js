#!/usr/bin/env node
'use strict';

/*
 * May this be published? Asked before anything is signed, uploaded or pushed.
 *
 *   node scripts/release-gate.js                        the release in VERSION: its tag, this commit, and the
 *                                                       "Release Verification" job of THAT tag's release run
 *   node scripts/release-gate.js --artifact <file>...   also: these files were built by that run, from this commit
 *   node scripts/release-gate.js --image <ref@sha256>   also: so was this Docker image
 *   node scripts/release-gate.js --record <out.json> <file>... [--version-only <file>...]
 *                                                       also: write down what was made on this computer, and from what
 *   node scripts/release-gate.js --commit [--wait <minutes>]
 *                                                       this commit without a tag: the "ScreenTinker Security Gate"
 *                                                       job of its CI run (a TestFlight build, and release.yml itself)
 *
 * The two names are different on purpose: one is about a commit on a branch, the other about a tag's
 * release, and a result for one is never taken for the other. Each is looked up in its own workflow, for the
 * exact commit, in the newest run and that run's latest attempt.
 *
 * It passes only when nothing here differs from the commit: a changed, deleted or added file is another
 * build. A run of another commit, tag or workflow, a moved tag, a run still going, or no answer
 * from GitHub is a no. There is no switch to skip it. It only reads (--record writes the one file).
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const CI = { file: '.github/workflows/ci.yml', job: 'ScreenTinker Security Gate' };
const RELEASE = { file: '.github/workflows/release.yml', job: 'Release Verification' };
/* The jobs of the release run that build something. One can fail and be re-run without the other. */
const FILES_JOB = 'Tarball + Tizen .wgt + GitHub Release';
const IMAGE_JOB = 'Docker image (amd64 + arm64) -> ghcr';
const RUN_LABEL = 'io.screentinker.release.run';

/* What is built on this computer reads these folders, and a build does not ask git what is ignored. So
 * an ignored file in them counts as added, unless it is one of the known local files and outputs. */
const BUILT_FROM = ['android', 'native', 'roku', 'shared'];
const LOCAL = [/^android\/(\.gradle|build|app\/build)\/$/, /^android\/(local\.properties|release-key\.jks|[^/]+\.apk)$/,
  /^native\/(dist|\.pytest_cache)\/$/, /^native\/(.+\/)?__pycache__\/$/, /^roku\/node_modules\/$/];

class No extends Error {}
class NotYet extends No {}
function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.error || r.status !== 0) throw new No(`${cmd} ${args.slice(0, 2).join(' ')} failed: ${String((r.error && r.error.message) || r.stderr || '').trim().split('\n')[0]}`);
  return r.stdout;
}
const git = (...a) => run('git', a);
function json(text, who) { try { return JSON.parse(text); } catch { throw new No(`${who} did not answer with JSON`); } }
const api = (p) => json(run('gh', ['api', '-H', 'Accept: application/vnd.github+json', `repos/{owner}/{repo}${p ? '/' + p : ''}`]), 'GitHub');

function cleanCheckout() {
  const list = (...a) => git('status', '--porcelain', '-z', ...a).split('\0').filter(Boolean);
  const say = (why, files) => { throw new No(`this checkout is not the commit, ${why}:\n${files.slice(0, 10).map((f) => '  ' + f).join('\n')}`); };
  const dirty = list('--untracked-files=all');
  if (dirty.length) say('these files differ (commit them, or move what is yours out of the checkout)', dirty);
  // A file git was told not to look at is not reported above.
  const unseen = git('ls-files', '-v', '-z').split('\0').filter((l) => l && !l.startsWith('H '));
  if (unseen.length) say('git was told to ignore changes in these (git update-index --no-assume-unchanged, --no-skip-worktree)', unseen);
  const here = BUILT_FROM.filter((d) => fs.existsSync(path.join(ROOT, d)));
  const extra = !here.length ? [] : list('--untracked-files=all', '--ignored=matching', '--', ...here).map((l) => l.slice(3)).filter((f) => !LOCAL.some((re) => re.test(f)));
  if (extra.length) say('git ignores these, and a build would still pick them up', extra);
  return git('rev-parse', 'HEAD').trim();
}

function tagged(sha, tag) {
  let here;
  try { here = git('rev-parse', '--verify', `refs/tags/${tag}^{commit}`).trim(); } catch { throw new No(`there is no tag ${tag} here`); }
  if (here !== sha) throw new No(`${tag} is ${here.slice(0, 12)}, this checkout is ${sha.slice(0, 12)}`);
  const ref = api(`git/ref/tags/${tag}`);
  let o = ref && ref.object;
  if (o && o.type === 'tag') o = api(`git/tags/${o.sha}`).object;   // an annotated tag points at the commit through itself
  if (!o || o.type !== 'commit' || o.sha !== sha) throw new No(`${tag} on GitHub is not this commit`);
}

/** Every job of a run: of its latest attempt, or of the one named. */
function jobsOf(id, attempt) {
  const jobs = [];
  for (let page = 1; ; page++) {
    const r = api(`actions/runs/${id}/${attempt ? `attempts/${attempt}/jobs?` : 'jobs?filter=latest&'}per_page=100&page=${page}`);
    const got = r.jobs || [];
    jobs.push(...got);
    if (!got.length || jobs.length >= (r.total_count || 0)) return jobs;
  }
}
function succeeded(runId, name, sha, attempt) {
  const at = `run ${runId}${attempt ? ` attempt ${attempt}` : ''}`;
  const jobs = jobsOf(runId, attempt).filter((j) => j.name === name);
  if (jobs.length !== 1) throw new No(`${at} has no single job "${name}"`);
  const [j] = jobs;
  if (j.head_sha !== sha) throw new No(`"${name}" of ${at} is about another commit`);
  if (j.status !== 'completed') throw new NotYet(`"${name}" of ${at} is ${j.status}`);
  if (j.conclusion !== 'success') throw new No(`"${name}" of ${at} is ${j.conclusion}`);
  return j;
}
/** The newest run of one workflow for this commit. A run of another workflow with a job of the same name is not it. */
function newestRun(wf, sha, events, branch) {
  const file = path.basename(wf.file);
  const runs = (api(`actions/workflows/${file}/runs?head_sha=${sha}&per_page=100`).workflow_runs || [])
    .filter((r) => r.head_sha === sha && events.includes(r.event) && String(r.path || '').split('@')[0] === wf.file && (!branch || r.head_branch === branch));
  return runs.sort((a, b) => b.run_number - a.run_number)[0] || null;
}

function release(sha, tag) {
  const r = newestRun(RELEASE, sha, ['push'], tag);
  if (!r) throw new No(`GitHub has no release run for ${tag} at ${sha.slice(0, 12)}`);
  succeeded(r.id, RELEASE.job, sha);
  return r.id;
}

/* A pull request's run is not enough: it tested the change merged with a branch, which is another commit. */
function commitPassed(sha) {
  const r = newestRun(CI, sha, ['push', 'workflow_dispatch']);
  if (!r) throw new NotYet(`GitHub has no CI run of ${sha.slice(0, 12)} itself`);
  try { succeeded(r.id, CI.job, sha); } catch (e) {
    // The summing-up job does not exist until the jobs it waits for are done.
    if (r.status !== 'completed') throw new NotYet(`CI run ${r.id} is ${r.status}`);
    throw new No(`${e.message}. If it was cancelled by a later push: gh run rerun ${r.id}`);
  }
  return `CI run ${r.id}`;
}
function waitFor(minutes, ask) {
  const until = Date.now() + minutes * 60000;
  for (;;) {
    try { return ask(); } catch (e) {
      if (!(e instanceof NotYet) || Date.now() >= until) throw e;
      console.log(`    waiting: ${e.message}`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(30000, Math.max(0, until - Date.now())));
    }
  }
}

const sha256 = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const RUN_URI = /\/actions\/runs\/(\d+)\/attempts\/(\d+)$/;

/** This file came out of that run: GitHub's signed provenance names the commit, the tag, the workflow, the run and the attempt. */
function artifact(file, sha, tag, runId, repo) {
  const f = path.resolve(file);
  if (!fs.existsSync(f)) throw new No(`${file} is not there`);
  const got = json(run('gh', ['attestation', 'verify', f, '--repo', repo, '--signer-workflow', `${repo}/${RELEASE.file}`,
    '--source-digest', sha, '--source-ref', `refs/tags/${tag}`, '--deny-self-hosted-runners', '--format', 'json']), 'gh attestation');
  const digest = sha256(f);
  const by = (Array.isArray(got) ? got : []).map((a) => a.verificationResult || {}).filter((v) => ((v.statement || {}).subject || []).some((s) => s.digest && s.digest.sha256 === digest))
    .map((v) => ((v.signature || {}).certificate || {}))
    .filter((c) => c.sourceRepositoryDigest === sha && c.sourceRepositoryRef === `refs/tags/${tag}`)
    .map((c) => RUN_URI.exec(String(c.runInvocationURI || ''))).filter((m) => m && m[1] === String(runId));
  if (!by.length) throw new No(`${path.basename(f)} was not built by release run ${runId}`);
  const attempt = Math.max(...by.map((m) => Number(m[2])));
  succeeded(runId, FILES_JOB, sha, attempt);
  console.log(`    ${path.basename(f)}: sha256 ${digest}, run ${runId} attempt ${attempt}, commit ${sha.slice(0, 12)}`);
}

/** The image has no provenance of its own: its digest is fixed by the caller, and the labels CI wrote into it name the commit and the run. */
function image(ref, sha, runId) {
  if (!/@sha256:[0-9a-f]{64}$/.test(ref)) throw new No(`${ref} names no digest`);
  const got = json(run('docker', ['buildx', 'imagetools', 'inspect', ref, '--format', '{{json .Image}}']), 'docker');
  const all = got && got.config ? [got] : Object.values(got || {});
  if (!all.length) throw new No(`${ref} lists no image`);
  const attempts = all.map((i) => {
    const l = (i.config && i.config.Labels) || {};
    const m = /^(\d+)\/(\d+)$/.exec(l[RUN_LABEL] || '');
    if (l['org.opencontainers.image.revision'] !== sha || !m || m[1] !== String(runId)) throw new No(`${ref} was not built by release run ${runId} from this commit`);
    return m[2];
  });
  if (new Set(attempts).size !== 1) throw new No(`${ref} mixes two builds`);
  succeeded(runId, IMAGE_JOB, sha, attempts[0]);
  console.log(`    ${ref}: run ${runId} attempt ${attempts[0]}, commit ${sha.slice(0, 12)}`);
}

function record(out, files, versionOnly, sha, tag, runId) {
  const entry = (source) => (f) => ({ name: path.basename(f), sha256: sha256(f), bytes: fs.statSync(f).size, source });
  const list = [...files.map(entry('built on the release computer from this commit')), ...versionOnly.map(entry('built elsewhere: only its version was checked'))];
  if (!list.length) throw new No('--record needs files');
  fs.writeFileSync(out, JSON.stringify({ tag, commit: sha, release_run: runId, recorded_at: new Date().toISOString(), files: list }, null, 2) + '\n');
  for (const f of list) console.log(`    ${f.name}: sha256 ${f.sha256} (${f.source})`);
}

function parse(argv) {
  const o = { mode: argv[0] ? argv[0].replace(/^--/, '') : 'release', args: argv.slice(1) };
  const bad = (m) => { throw new No(m); };
  if (argv[0] && !['--artifact', '--image', '--record', '--commit'].includes(argv[0])) bad(`unknown option ${argv[0]}`);
  if (o.mode === 'commit') {
    if (o.args.length && !(o.args.length === 2 && o.args[0] === '--wait' && /^\d{1,3}$/.test(o.args[1]))) bad(`unknown option ${o.args.join(' ')}`);
    o.wait = Number(o.args[1] || 0);
    return o;
  }
  if (o.mode === 'record') {
    o.out = o.args.shift();
    const i = o.args.indexOf('--version-only');
    o.versionOnly = i < 0 ? [] : o.args.splice(i).slice(1);
  }
  const stray = o.args.concat(o.versionOnly || []).find((a) => a.startsWith('-'));
  if (stray) bad(`unknown option ${stray}`);
  if (o.mode !== 'release' && !o.out && !o.args.length) bad(`--${o.mode} needs a name`);
  if (o.mode === 'image' && o.args.length !== 1) bad('--image takes one image');
  return o;
}

function main(argv) {
  try {
    const o = parse(argv);
    const sha = cleanCheckout();
    if (o.mode === 'commit') {
      console.log(`==> ${sha.slice(0, 12)} passed the ${CI.job}: ${waitFor(o.wait, () => commitPassed(sha))}`);
      return 0;
    }
    const tag = 'v' + fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
    tagged(sha, tag);
    const id = release(sha, tag);
    console.log(`==> ${tag} (${sha.slice(0, 12)}) passed ${RELEASE.job}: release run ${id}`);
    if (o.mode === 'artifact') { const repo = api('').full_name; for (const f of o.args) artifact(f, sha, tag, id, repo); }
    if (o.mode === 'image') image(o.args[0], sha, id);
    if (o.mode === 'record') record(o.out, o.args, o.versionOnly, sha, tag, id);
    return 0;
  } catch (e) {
    if (!(e instanceof No)) throw e;
    console.error(`REFUSED: ${e.message}\nNothing was published (docs/security-gate.md).`);
    return 1;
  }
}
if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { CI, RELEASE, FILES_JOB, IMAGE_JOB, RUN_LABEL };
