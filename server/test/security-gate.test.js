'use strict';

/*
 * The gate is only worth what it refuses. This runs it, the CI job that sums it up and the check in
 * front of a release against everything that must not count as a pass: a failed test, a missing file, an
 * empty or crashed one, a skip, a cancelled job, another commit, a moved tag, no answer.
 * (docs/security-gate.md)
 */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const yaml = require('js-yaml');

const SERVER = path.join(__dirname, '..');
const REPO = path.join(SERVER, '..');
const read = (p) => fs.readFileSync(path.join(REPO, p), 'utf8');
const gate = require('../scripts/security-gate');
const { CI, RELEASE, FILES_JOB, IMAGE_JOB, RUN_LABEL } = require('../../scripts/release-gate');
const GATE = CI.job;
const sha256 = (t) => require('node:crypto').createHash('sha256').update(t).digest('hex');
const MANIFEST = JSON.parse(read('server/test/security-gate.json'));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'st-gatetest-'));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const env = (extra = {}) => { const e = { ...process.env, ...extra }; delete e.NODE_TEST_CONTEXT; if (!('GATE_BASE_REF' in extra)) delete e.GATE_BASE_REF; return e; };

test('the manifest is complete, and covers what the gate is for', () => {
  const TEN = ['scan', 'rendering', 'authorization', 'scoped-roles', 'tenancy', 'approval', 'isolation', 'sessions', 'outbound', 'hardening'];
  assert.deepEqual(gate.AREAS, TEN);
  assert.deepEqual(MANIFEST.areas.map((a) => a.id).sort(), [...TEN].sort());
  assert.deepEqual(gate.checkManifest(MANIFEST, { areas: TEN }), []);
  for (const id of TEN) assert.deepEqual(gate.checkManifest({ ...MANIFEST, areas: MANIFEST.areas.filter((a) => a.id !== id) }, { areas: TEN }), [`area ${id}: required and missing`]);
});

test('an exception needs every field, a date that has not passed, and another suite that covers it', () => {
  const m = (x) => ({ areas: [{ id: 'a', what: 'w', asvs: ['1'], suites: { 'security-static.test.js': 1, 'security-gate.test.js': 1 } }], exceptions: [x] });
  const whole = { suite: 'security-static.test.js', test: 't', reason: 'r', scope: 's', reviewer: 'p', covered_by: 'security-gate.test.js', review_by: '2099-01-01' };
  assert.deepEqual(gate.checkManifest(m(whole)), []);
  for (const f of gate.EXCEPTION_FIELDS) assert.equal(gate.checkManifest(m({ ...whole, [f]: '' })).length, 1, f);
  assert.match(gate.checkManifest(m({ ...whole, review_by: '2020-01-01' }))[0], /has passed/);
  for (const review_by of ['2099-02-30', '2099-13-01', '2099-00-10', 'next year', '2099-1-1']) assert.match(gate.checkManifest(m({ ...whole, review_by }))[0], /is not a date/, review_by);
  assert.match(gate.checkManifest(m({ ...whole, covered_by: 'nothing.test.js' }))[0], /covered_by/);
  assert.match(gate.checkManifest(m({ ...whole, covered_by: whole.suite }))[0], /another required suite/, 'a suite does not cover its own gap');
});

test('the scanner baseline may shrink and never grow', () => {
  const b = { entries: { 'r|f|a': 2, 'r|f|b': 1 } };
  assert.deepEqual(gate.baselineGrowth(b, { entries: { 'r|f|a': 1 } }), []);
  assert.deepEqual(gate.baselineGrowth(b, { entries: { 'r|f|a': 3, 'r|f|c': 1 } }), ['r|f|a', 'r|f|c']);
});

test('what the manifest stops asking for is refused, or written down and shown to a reviewer', () => {
  const m = (areas, more = {}) => ({ areas: Object.entries(areas).map(([id, suites]) => ({ id, suites })), ...more });
  const was = m({ one: { 'a.test.js': 5, 'b.test.js': 3 }, two: { 'c.test.js': 2 } });
  const none = { problems: [], review: [] };
  assert.deepEqual(gate.manifestChanges(was, was), none);
  assert.deepEqual(gate.manifestChanges(was, m({ one: { 'a.test.js': 6, 'c.test.js': 2 }, two: { 'b.test.js': 3, 'new.test.js': 1 } })), none, 'more tests, a new suite and a move are no loss');
  for (const [now, what, to, why] of [
    [m({ one: { 'a.test.js': 5 }, two: { 'c.test.js': 2 } }), 'b.test.js', 0, /b\.test\.js: no longer required \(3 tests\)/],
    [m({ one: { 'a.test.js': 4, 'b.test.js': 3 }, two: { 'c.test.js': 2 } }), 'a.test.js', 4, /5 tests were required, now 4/],
    [m({ one: { 'a.test.js': 5, 'b.test.js': 3, 'c.test.js': 2 } }), 'area two', 0, /area two is gone/],
  ]) {
    const quiet = gate.manifestChanges(was, now);
    assert.equal(quiet.problems.length, 1); assert.match(quiet.problems[0], why);
    const said = gate.manifestChanges(was, { ...now, reductions: [{ what, to, reason: 'merged into another file' }] });
    assert.deepEqual(said.problems, []); assert.equal(said.review.length, 1);
    assert.match(said.review[0], why); assert.match(said.review[0], /merged into another file/);
    assert.equal(gate.manifestChanges(was, { ...now, reductions: [{ what, to: to + 1, reason: 'x' }] }).problems.length, 1, 'only the number written down');
  }
  const x = { suite: 'a.test.js', test: 't', reason: 'r', scope: 's', reviewer: 'p', covered_by: 'b.test.js', review_by: '2099-01-01' };
  const added = gate.manifestChanges(was, { ...was, exceptions: [x] });
  assert.deepEqual(added.problems, []); assert.match(added.review[0], /new exception: a\.test\.js "t"/);
  assert.deepEqual(gate.manifestChanges({ ...was, exceptions: [x] }, { ...was, exceptions: [x] }), none);
  assert.match(gate.manifestChanges({ ...was, exceptions: [x] }, { ...was, exceptions: [{ ...x, review_by: '2100-01-01' }] }).review[0], /2100/, 'a longer date is a new exception');
  assert.match(gate.checkManifest({ ...MANIFEST, reductions: [{ what: 'a.test.js', to: 1, reason: '' }] })[0], /reduction 1/);
});

/* A small server folder with the real gate in it. The scan is a stub: it has tests of its own. */
function sandbox(name, suites, files) {
  const dir = path.join(TMP, name);
  for (const d of ['scripts', 'test']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  for (const f of ['security-gate.js', 'security-gate-reporter.mjs']) fs.copyFileSync(path.join(SERVER, 'scripts', f), path.join(dir, 'scripts', f));
  const own = path.join(dir, 'scripts', 'security-gate.js');   // its manifest has one area
  fs.writeFileSync(own, fs.readFileSync(own, 'utf8').replace(/^const AREAS = .*$/m, "const AREAS = ['one'];"));
  fs.writeFileSync(path.join(dir, 'scripts', 'security-scan.js'), 'module.exports = { scanAll: () => [], loadBaseline: () => ({ entries: {} }), compare: () => ({ added: [], stale: [] }), format: String };');
  fs.writeFileSync(path.join(dir, 'test', 'security-gate.json'), JSON.stringify({ areas: [{ id: 'one', what: 'w', asvs: ['1'], suites }], exceptions: [] }));
  for (const [f, s] of Object.entries(files)) fs.writeFileSync(path.join(dir, 'test', f), s);
  const out = path.join(dir, 'result.json');
  const r = spawnSync(process.execPath, [path.join(dir, 'scripts', 'security-gate.js'), '--out', out], { encoding: 'utf8', env: env() });
  return { code: r.status, ...JSON.parse(fs.readFileSync(out, 'utf8')) };
}
const T = "const { test } = require('node:test'); const assert = require('node:assert');\n";
const GOOD = T + "test('a', () => {}); test('b', () => {});";

test('it passes when every required suite ran', () => {
  const r = sandbox('good', { 'a.test.js': 2 }, { 'a.test.js': GOOD });
  assert.deepEqual([r.code, r.result, r.tests, r.problems], [0, 'pass', 2, []]);
});

for (const [name, suites, files, why] of [
  ['a failed assertion', { 'a.test.js': 2 }, { 'a.test.js': T + "test('a', () => {}); test('b', () => assert.ok(false));" }, /failed: b/],
  ['a missing suite', { 'a.test.js': 2, 'gone.test.js': 1 }, { 'a.test.js': GOOD }, /gone\.test\.js: required and missing/],
  ['a suite with no tests', { 'a.test.js': 2, 'empty.test.js': 1 }, { 'a.test.js': GOOD, 'empty.test.js': '// nothing' }, /empty\.test\.js: no test ran/],
  ['a suite that crashes', { 'a.test.js': 2, 'crash.test.js': 1 }, { 'a.test.js': GOOD, 'crash.test.js': "throw new Error('x')" }, /crash\.test\.js/],
  ['a suite that leaves early', { 'a.test.js': 2 }, { 'a.test.js': 'process.exit(0);\n' + GOOD }, /a\.test\.js: no test ran/],
  ['a skipped test', { 'a.test.js': 2 }, { 'a.test.js': T + "test('a', () => {}); test('b', { skip: 'no browser' }, () => {});" }, /skipped: b \(no browser\)/],
  ['a test marked to do', { 'a.test.js': 2 }, { 'a.test.js': T + "test('a', () => {}); test('b', { todo: true }, () => {});" }, /skipped: b/],
  ['fewer tests than recorded', { 'a.test.js': 3 }, { 'a.test.js': GOOD }, /2 tests ran, 3 are recorded/],
]) {
  test(`it fails on ${name}`, () => {
    const r = sandbox(name.replace(/\W/g, '-'), suites, files);
    assert.equal(r.code, 1);
    assert.equal(r.result, 'fail');
    assert.match(r.problems.join('\n'), why);
  });
}

test('it judges only the commit it was asked about', () => {
  const r = spawnSync(process.execPath, ['scripts/security-gate.js', '--expect-sha', '0'.repeat(40)], { cwd: SERVER, encoding: 'utf8', env: env() });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /this checkout is/);
  assert.match(r.stdout, /0 suites, 0 tests/);
});

test('with the right commit it passes, and not with one byte changed, a file added or a file gone', () => {
  const dir = path.join(TMP, 'good');
  fs.rmSync(path.join(dir, 'result.json'));
  const g = (...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  g('init', '-q'); g('add', 'scripts', 'test'); g('commit', '-qm', 'one');
  const sha = g('rev-parse', 'HEAD');
  const ask = () => spawnSync(process.execPath, ['scripts/security-gate.js', '--expect-sha', sha], { cwd: dir, encoding: 'utf8', env: env() });
  const yes = ask(); assert.equal(yes.status, 0, yes.stdout);
  fs.appendFileSync(path.join(dir, 'test', 'a.test.js'), '\n');
  const refused = (why) => { const no = ask(); assert.equal(no.status, 1, why); assert.match(no.stdout, /changes that are not in the commit/); };
  refused('changed'); g('checkout', '-q', '--', '.');
  fs.writeFileSync(path.join(dir, 'test', 'new.js'), ''); refused('added'); fs.rmSync(path.join(dir, 'test', 'new.js'));
  fs.rmSync(path.join(dir, 'scripts', 'security-gate-reporter.mjs')); refused('gone'); g('checkout', '-q', '--', '.');
  assert.equal(ask().status, 0);
});

test('compared with an earlier revision: the first manifest is said to be the first, a loss fails, no revision fails', () => {
  const dir = path.join(TMP, 'good');
  const g = (...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...a], { cwd: dir, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  const file = path.join(dir, 'test', 'security-gate.json'), base = path.join(dir, 'test', 'security-baseline.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(base, '{"entries":{}}'); fs.rmSync(file);
  g('add', '-A'); g('commit', '-qm', 'before the gate'); const before = g('rev-parse', 'HEAD');
  const put = (m) => fs.writeFileSync(file, JSON.stringify(m));
  put(manifest); g('add', '-A'); g('commit', '-qm', 'the gate'); const first = g('rev-parse', 'HEAD');
  const ask = (ref, more = {}) => spawnSync(process.execPath, ['scripts/security-gate.js', '--require-base'], { cwd: dir, encoding: 'utf8', env: env({ GATE_BASE_REF: ref, GITHUB_ACTIONS: '', ...more }) });
  const one = ask(before, { GITHUB_ACTIONS: 'true' });
  assert.equal(one.status, 0, one.stdout); assert.match(one.stdout, /FOR A REVIEWER: .*this one is the first/); assert.match(one.stdout, /^::warning /m);
  const same = ask(first); assert.equal(same.status, 0, same.stdout); assert.doesNotMatch(same.stdout, /FOR A REVIEWER/);
  const less = { ...manifest, areas: [{ ...manifest.areas[0], suites: { 'a.test.js': 1 } }] };
  put(less); const lost = ask(first); assert.equal(lost.status, 1); assert.match(lost.stdout, /2 tests were required, now 1/);
  put({ ...less, reductions: [{ what: 'a.test.js', to: 1, reason: 'one was a duplicate' }] });
  const said = ask(first); assert.equal(said.status, 0, said.stdout); assert.match(said.stdout, /FOR A REVIEWER: .*one was a duplicate/);
  for (const ref of ['', 'f'.repeat(40), 'no-such-ref']) { const r = ask(ref); assert.equal(r.status, 1, ref); assert.match(r.stdout, /earlier revision|cannot read/); }
});

/* ------------------------------------------------------------------ the workflows ------------- */
const wf = (n) => yaml.load(read(`.github/workflows/${n}.yml`), { schema: yaml.CORE_SCHEMA });
const ci = wf('ci'), release = wf('release'), checks = wf('security-checks'), testflight = wf('testflight');

test('CI runs the gate for every pull request and merge group, without a path or branch filter', () => {
  assert.ok('pull_request' in ci.on && ci.on.pull_request === null, 'pull_request has no filter');
  assert.ok('merge_group' in ci.on && ci.on.merge_group === null);
  assert.ok(ci.on.push.branches.includes('main'));
  assert.ok(!ci.on.push.paths && !ci.on.push['paths-ignore']);
  assert.deepEqual(Object.keys(checks.on), ['workflow_call'], 'the shared checks have no trigger of their own');
  assert.match(checks.jobs.run.steps.map((s) => s.run || '').join('\n'), /npm run security:gate -- --expect-sha "\$GITHUB_SHA" --require-base/);
});

test('every event picks a revision to compare with, or the run fails', () => {
  const dir = path.join(TMP, 'pick'); fs.mkdirSync(dir);
  const g = (...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...a], { cwd: dir, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  g('init', '-q'); const c = ['one', 'two', 'three', 'four'].map((m) => { g('commit', '-q', '--allow-empty', '-m', m); return g('rev-parse', 'HEAD'); });
  g('tag', 'v1.0.0', c[0]); g('tag', 'v1.0.1', c[2]);
  const step = checks.jobs.run.steps.find((s) => /Earlier revision/.test(s.name || ''));
  const pick = (vars) => {
    const out = path.join(TMP, 'pick.env'); fs.writeFileSync(out, '');
    const r = spawnSync('bash', ['-e', '-c', step.run], { cwd: dir, encoding: 'utf8', env: env({ GITHUB_ENV: out, PR_BASE: '', QUEUE_BASE: '', BEFORE: '', ...vars }) });
    return r.status === 0 ? fs.readFileSync(out, 'utf8').trim().replace('GATE_BASE_REF=', '') : 'failed';
  };
  const at = (EVENT, GITHUB_REF, GITHUB_SHA, more) => pick({ EVENT, GITHUB_REF, GITHUB_SHA, ...more });
  const zero = '0'.repeat(40), gone = 'f'.repeat(40);
  assert.equal(at('pull_request', 'refs/pull/1/merge', c[3], { PR_BASE: c[1] }), c[1]);
  assert.equal(at('merge_group', 'refs/heads/q', c[3], { QUEUE_BASE: c[2] }), c[2]);
  assert.equal(at('push', 'refs/heads/main', c[3], { BEFORE: c[1] }), c[1]);
  assert.equal(at('push', 'refs/heads/new', c[1], { BEFORE: zero }), c[0], 'a new branch: the release before');
  assert.equal(at('push', 'refs/tags/v1.0.1', c[2], { BEFORE: zero }), c[0], 'a release: the release before, not itself');
  assert.equal(at('workflow_dispatch', 'refs/heads/main', c[3]), c[2]);
  assert.equal(at('push', 'refs/heads/main', c[3], { BEFORE: gone }), 'failed', 'a forced push');
  assert.equal(at('pull_request', 'refs/pull/1/merge', c[3]), 'failed');
  assert.equal(at('push', 'refs/tags/v1.0.0', c[0]), 'failed', 'no release before this one');
});

test('the CI check and the release check have names of their own, and no other job has either', () => {
  assert.equal(CI.job, 'ScreenTinker Security Gate'); assert.equal(RELEASE.job, 'Release Verification');
  const where = { [CI.job]: [], [RELEASE.job]: [], [FILES_JOB]: [], [IMAGE_JOB]: [] }, callers = [];
  for (const f of fs.readdirSync(path.join(REPO, '.github/workflows'))) {
    for (const j of Object.values(wf(f.replace(/\.ya?ml$/, '')).jobs)) {
      if (where[j.name]) where[j.name].push(f);
      if (j.uses === './.github/workflows/security-checks.yml') callers.push(j.name);
    }
  }
  assert.deepEqual(where, { [CI.job]: ['ci.yml'], [RELEASE.job]: ['release.yml'], [FILES_JOB]: ['release.yml'], [IMAGE_JOB]: ['release.yml'] });
  assert.equal(callers.length, 3); assert.equal(new Set(callers).size, 3, 'one name for each caller');
  for (const x of [CI, RELEASE]) assert.ok(fs.existsSync(path.join(REPO, x.file)));
});

test('a release waits for the CI result of its own commit, and may only read it', () => {
  const j = release.jobs['ci-evidence'];
  assert.deepEqual(j.permissions, { contents: 'read', actions: 'read' });
  const [, min] = /node scripts\/release-gate\.js --commit --wait (\d+)$/.exec(j.steps.at(-1).run);
  assert.ok(Number(min) < j['timeout-minutes']);
  assert.ok(!j['continue-on-error']);
});

test('no job waits for itself, by any way round', () => {
  for (const w of [ci, release, testflight]) {
    const visit = (n, way) => { assert.ok(!way.includes(n), [...way, n].join(' -> ')); for (const m of [].concat(w.jobs[n].needs || [])) visit(m, [...way, n]); };
    for (const n of Object.keys(w.jobs)) visit(n, []);
  }
  assert.deepEqual([release.jobs.artifacts.needs, release.jobs.docker.needs], ['release-verification', 'release-verification'], 'neither build waits for the other');
});

test('exactly one job per workflow has the required name, and it waits for the jobs it names', () => {
  for (const [w, name, least] of [[ci, GATE, ['security', 'test', 'test-floor', 'smoke', 'licenses', 'android-test']], [release, RELEASE.job, ['verify', 'test', 'security', 'ci-evidence']]]) {
    const named = Object.values(w.jobs).filter((j) => j.name === name);
    assert.equal(named.length, 1);
    const [j] = named;
    assert.equal(j.if, 'always()', 'a skipped required check counts as passing');
    const step = j.steps[0];
    assert.deepEqual(step.env.REQUIRED.split(' '), j.needs, 'what it checks is what it waits for');
    for (const n of least) assert.ok(j.needs.includes(n), n);
    for (const n of j.needs) { assert.ok(w.jobs[n], n); assert.ok(!w.jobs[n]['continue-on-error'], n); }
    assert.equal(w.jobs.security.uses, './.github/workflows/security-checks.yml');
  }
});

test('the summing-up job succeeds only when every job did', (t) => {
  if (spawnSync('jq', ['--version']).status !== 0) assert.fail('this test needs jq');
  for (const [w, name] of [[ci, GATE], [release, RELEASE.job]]) {
    const step = Object.values(w.jobs).find((j) => j.name === name).steps[0];
    const names = step.env.REQUIRED.split(' ');
    const ask = (needs) => spawnSync('bash', ['-e', '-c', step.run], { encoding: 'utf8', env: env({ NEEDS: JSON.stringify(needs), REQUIRED: step.env.REQUIRED }) }).status;
    const good = Object.fromEntries(names.map((n) => [n, { result: 'success' }]));
    assert.equal(ask(good), 0);
    for (const n of names) {
      for (const result of ['failure', 'cancelled', 'skipped', '']) assert.notEqual(ask({ ...good, [n]: { result } }), 0, `${n} ${result}`);
      const { [n]: _gone, ...rest } = good;
      assert.notEqual(ask(rest), 0, `${n} missing`);
    }
    assert.notEqual(ask({}), 0);
  }
  t.diagnostic('checked every job of both workflows');
});

test('nothing publishes without the gate, and nothing that tests can publish', () => {
  const secrets = (j) => /\$\{\{[^}]*secrets\./.test(JSON.stringify(j));
  const waits = (w, name, on, seen = new Set()) => { const j = w.jobs[name]; if (seen.has(name)) return false; seen.add(name); const needs = [].concat(j.needs || []); return needs.includes(on) || needs.some((n) => waits(w, n, on, seen)); };
  const canWrite = (j) => Object.values(j.permissions || {}).includes('write');
  let publishing = 0;
  for (const [w, on] of [[release, 'release-verification'], [testflight, 'security']]) {
    assert.deepEqual(w.permissions, { contents: 'read' });
    for (const [name, j] of Object.entries(w.jobs)) {
      if (!secrets(j) && !canWrite(j)) continue;
      publishing++;
      assert.ok(waits(w, name, on), `${name} waits for ${on}`);
      assert.doesNotMatch(String(j.if || ''), /always\(\)|failure\(\)|cancelled\(\)/, `${name} is skipped when the gate is not green`);
    }
  }
  assert.equal(publishing, 3, 'the release files, the image and TestFlight');
  for (const w of [ci, checks]) {
    assert.deepEqual(w.permissions, { contents: 'read' });
    for (const [name, j] of Object.entries(w.jobs)) assert.ok(!secrets(j) && !canWrite(j), `${name} has nothing to publish with`);
  }
  for (const f of fs.readdirSync(path.join(REPO, '.github/workflows'))) {
    const text = read('.github/workflows/' + f);
    if (!['release.yml', 'testflight.yml'].includes(f)) assert.doesNotMatch(text, /contents: write|packages: write|gh release|secrets\.(?!GITHUB_TOKEN)/, `${f} publishes: put it behind the gate`);
    assert.doesNotMatch(text, /^\s*(pull_request_target|workflow_run):/m, `${f}: untrusted code with a trusted token`);
  }
});

test('the scripts that publish from a workstation ask first', () => {
  const fin = read('scripts/finalize-release.sh');
  const asks = [...fin.matchAll(/^\s*node scripts\/release-gate\.js(?: --(\w+) .*)?$/gm)];
  assert.deepEqual(asks.map((m) => m[1]), [undefined, 'artifact', 'record', 'image']);
  const [first, files, made, img] = asks.map((m) => m.index);
  assert.match(fin, /^set -euo pipefail$/m);
  assert.ok(first < fin.indexOf('RELEASE_ENV='), 'before a password is read');
  assert.ok(files > fin.indexOf('-p autorun.zip') && files < fin.indexOf('ops/release-key.sh packages'), 'after the download, before the signing');
  for (const f of ['ScreenTinker.wgt', 'ScreenTinker.ipk', 'com.lg.app.signage.ipk', 'autorun.zip']) assert.ok(asks[1][0].includes(f), f);
  assert.ok(made > fin.indexOf('==> Assembling') && made < fin.indexOf('gh release upload'), 'before the upload');
  const [here, elsewhere] = asks[2][0].split('--version-only');
  for (const f of ['ScreenTinker.apk', '$PI_DEB', '$ROKU_ZIP', '$OUT']) assert.ok(here.includes(f), f);
  for (const f of ['$VPKG', '$WIN_EXE']) assert.ok(elsewhere.includes(f), f);
  assert.ok(img < fin.indexOf('docker buildx build') && img > fin.indexOf('could not resolve the CI image digest'), 'before the image push, for the digest it is built on');
  assert.match(fin, /^git archive "\$TAG" server frontend/m, 'the source part is the tag, not the folder');
  const ios = read('scripts/ios-testflight.sh');
  assert.ok(ios.indexOf('release-gate.js" --commit') > 0 && ios.indexOf('release-gate.js" --commit') < ios.indexOf('xcodegen generate'));
  assert.doesNotMatch(ios, /GITHUB_ACTIONS/, 'no variable turns it off');
  assert.doesNotMatch(read('scripts/release-gate.js'), /process\.env/, 'no variable turns it off');
});

/* --------------------------------------------------- the check in front of a release ---------- */
function repoWith() {
  const dir = path.join(TMP, 'repo'), bin = path.join(TMP, 'bin');
  for (const d of ['scripts', 'server', 'android/app/src', 'native', 'roku']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  fs.mkdirSync(bin);
  fs.copyFileSync(path.join(REPO, 'scripts/release-gate.js'), path.join(dir, 'scripts/release-gate.js'));
  const files = { VERSION: '9.9.9\n', Dockerfile: 'x\n', 'server/a.js': '1\n', 'android/app/src/A.kt': 'a\n', 'native/n.py': 'n\n', 'roku/manifest': 'r\n',
    '.gitignore': '*.log\nandroid/build/\nandroid/local.properties\nnode_modules/\n__pycache__/\n' };
  for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), t);
  // Stand in for GitHub and docker: answers from a file, by the start of the question. No network.
  const stub = (question) => `#!${process.execPath}
const a = JSON.parse(require('fs').readFileSync(process.env.ANSWERS, 'utf8'));
const v = process.argv.slice(2);
const p = ${question};
const k = Object.keys(a).filter((x) => p.startsWith(x)).sort((x, y) => y.length - x.length)[0];
if (k === undefined || a[k] === null) { console.error('not found'); process.exit(1); }
console.log(typeof a[k] === 'string' ? a[k] : JSON.stringify(a[k]));
`;
  fs.writeFileSync(path.join(bin, 'gh'), stub("v[0] === 'attestation' ? 'attest ' + require('path').basename(v[2]) + ' ' + v.slice(3).join(' ') : v.at(-1).replace('repos/{owner}/{repo}', '').replace('/', '') || 'the repo'"), { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'docker'), stub("'docker ' + v[3]"), { mode: 0o755 });
  const g = (...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...a], { cwd: dir, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  g('init', '-q'); g('add', '.'); g('commit', '-qm', 'one'); g('tag', '-a', 'v9.9.9', '-m', 'x');
  const ask = (answers, ...args) => {
    const f = path.join(TMP, 'answers.json'); fs.writeFileSync(f, JSON.stringify(answers));
    return spawnSync(process.execPath, ['scripts/release-gate.js', ...args], { cwd: dir, encoding: 'utf8', env: env({ PATH: bin + ':' + process.env.PATH, ANSWERS: f }) });
  };
  const no = (why, answers, ...args) => { const r = ask(answers, ...args); assert.equal(r.status, 1, `${why}: ${r.stdout}`); assert.match(r.stderr, why); assert.match(r.stderr, /^REFUSED/m); };
  const yes = (answers, ...args) => { const r = ask(answers, ...args); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  return { dir, g, no, yes, sha: g('rev-parse', 'HEAD') };
}
const repo = repoWith();
const { sha } = repo, other = 'f'.repeat(40), tag = 'v9.9.9';
const job = (name, x) => ({ name, head_sha: sha, status: 'completed', conclusion: 'success', ...x });
const run = (id, wfl, x) => ({ id, run_number: id, head_sha: sha, head_branch: tag, event: 'push', path: wfl.file, status: 'completed', ...x });
const jobs = (...list) => ({ total_count: list.length, jobs: list });
const RUNS = 'actions/workflows/release.yml/runs', JOBS = 'actions/runs/7/jobs', CIRUNS = 'actions/workflows/ci.yml/runs', CIJOBS = 'actions/runs/5/jobs';
const IMAGE = 'ghcr.io/x/y@sha256:' + 'a'.repeat(64);
const good = () => ({
  'the repo': { full_name: 'o/r' },
  'git/ref/tags/v9.9.9': { object: { type: 'tag', sha: 'a1' } }, 'git/tags/a1': { object: { type: 'commit', sha } },
  [RUNS]: { workflow_runs: [run(7, RELEASE)] },
  [JOBS]: jobs(job(RELEASE.job), job(FILES_JOB), job(IMAGE_JOB, { conclusion: 'failure' })),
  [CIRUNS]: { workflow_runs: [run(5, CI, { head_branch: 'main' })] }, [CIJOBS]: jobs(job(CI.job)),
});

test('a release is refused unless this commit, this tag and this run passed', () => {
  const { no, yes } = repo;
  yes(good());
  const rel = (x) => ({ ...good(), [JOBS]: jobs(job(RELEASE.job, x)) });
  for (const conclusion of ['failure', 'cancelled', 'skipped', 'timed_out']) no(new RegExp(`is ${conclusion}`), rel({ conclusion }));
  no(/is in_progress/, rel({ status: 'in_progress', conclusion: null }));
  no(/no single job/, { ...good(), [JOBS]: jobs() });
  no(/no single job/, { ...good(), [JOBS]: jobs(job(RELEASE.job), job(RELEASE.job)) });
  no(/no single job/, { ...good(), [JOBS]: jobs(job(CI.job)) });   // CI's name does not stand for the release's
  no(/about another commit/, rel({ head_sha: other }));
  const runs = (...r) => ({ ...good(), [RUNS]: { workflow_runs: r } });
  no(/no release run/, runs());
  no(/no release run/, runs(run(7, RELEASE, { head_branch: 'v9.9.8' })));
  no(/no release run/, runs(run(7, RELEASE, { head_sha: other })));
  no(/no release run/, runs(run(7, RELEASE, { path: '.github/workflows/other.yml' })));
  no(/no release run/, runs(run(7, RELEASE, { event: 'workflow_dispatch' })));
  no(/no single job/, { ...runs(run(7, RELEASE), run(8, RELEASE)), 'actions/runs/8/jobs': jobs() });   // the newest run decides
  no(/on GitHub is not this commit/, { ...good(), 'git/tags/a1': { object: { type: 'commit', sha: other } } });
  no(/failed/, { ...good(), [JOBS]: null });
  no(/did not answer with JSON/, { ...good(), [JOBS]: '<html>' });
  no(/unknown option/, good(), '--force');
  no(/unknown option/, good(), '--artifact', '--force');
  no(/needs a name/, good(), '--artifact');
});

test('a commit without a tag needs its own CI run: the right workflow, finished, and of that commit', () => {
  const { no, yes } = repo;
  yes(good(), '--commit');
  yes({ ...good(), [CIRUNS]: { workflow_runs: [run(5, CI, { event: 'workflow_dispatch' })] } }, '--commit');
  const runs = (x, y = {}) => ({ ...good(), [CIRUNS]: { workflow_runs: x }, ...y });
  no(/no CI run/, runs([]), '--commit');
  no(/no CI run/, runs([run(5, CI, { event: 'pull_request' })]), '--commit');   // that one tested a merge, another commit
  no(/no CI run/, runs([run(5, CI, { path: '.github/workflows/mine.yml' })]), '--commit');
  no(/no CI run/, runs([run(5, CI, { head_sha: other })]), '--commit');
  no(/CI run 5 is in_progress/, runs([run(5, CI, { status: 'in_progress' })], { [CIJOBS]: jobs() }), '--commit');
  no(/is cancelled\. .*gh run rerun 5/, runs([run(5, CI)], { [CIJOBS]: jobs(job(CI.job, { conclusion: 'cancelled' })) }), '--commit');
  no(/no single job/, runs([run(5, CI)], { [CIJOBS]: jobs(job(RELEASE.job)) }), '--commit');
  no(/no CI run/, runs([]), '--commit', '--wait', '0');
  no(/unknown option/, good(), '--commit', '--wait');
  no(/unknown option/, good(), '--commit', '--wait', 'soon');
  // The job is on the second page.
  const page = (n) => `actions/runs/5/jobs?filter=latest&per_page=100&page=${n}`;
  yes({ ...good(), [page(1)]: { total_count: 2, jobs: [job('x')] }, [page(2)]: { total_count: 2, jobs: [job(CI.job)] } }, '--commit');
});

test('a file is signed only when its own build made it, whatever the Docker job did', () => {
  const { dir, no, yes } = repo;
  const f = path.join(TMP, 'player.zip'); fs.writeFileSync(f, 'built');
  const digest = sha256('built');
  const cert = (x) => ({ sourceRepositoryDigest: sha, sourceRepositoryRef: 'refs/tags/' + tag, runInvocationURI: 'https://github.com/o/r/actions/runs/7/attempts/1', ...x });
  const said = (x, d = digest) => [{ verificationResult: { signature: { certificate: cert(x) }, statement: { subject: [{ name: 'player.zip', digest: { sha256: d } }] } } }];
  // What is asked of gh is part of the check: with another flag the stand-in has no answer.
  const Q = `attest player.zip --repo o/r --signer-workflow o/r/${RELEASE.file} --source-digest ${sha} --source-ref refs/tags/${tag} --deny-self-hosted-runners --format json`;
  const A1 = 'actions/runs/7/attempts/1/jobs', A2 = 'actions/runs/7/attempts/2/jobs';
  const all = (x) => ({ ...good(), [Q]: said(), [A1]: jobs(job(FILES_JOB), job(IMAGE_JOB, { conclusion: 'failure' })), ...x });
  const out = yes(all(), '--artifact', f);   // the Docker job failed, and this file is still good
  assert.match(out, new RegExp(`player\\.zip: sha256 ${digest}, run 7 attempt 1, commit ${sha.slice(0, 12)}`));
  yes(all({ [Q]: said({ runInvocationURI: 'https://github.com/o/r/actions/runs/7/attempts/2' }), [A1]: jobs(job(FILES_JOB, { conclusion: 'failure' })), [A2]: jobs(job(FILES_JOB)) }), '--artifact', f);
  no(/is failure/, all({ [A1]: jobs(job(FILES_JOB, { conclusion: 'failure' })) }), '--artifact', f);
  no(/no single job/, all({ [A1]: jobs() }), '--artifact', f);
  no(/failed/, all({ [Q]: null }), '--artifact', f);   // no provenance, or gh would not vouch for it
  no(/not built by release run 7/, all({ [Q]: said({ runInvocationURI: 'https://github.com/o/r/actions/runs/6/attempts/1' }) }), '--artifact', f);
  no(/not built by release run 7/, all({ [Q]: said({ sourceRepositoryDigest: other }) }), '--artifact', f);
  no(/not built by release run 7/, all({ [Q]: said({ sourceRepositoryRef: 'refs/tags/v9.9.8' }) }), '--artifact', f);
  no(/not built by release run 7/, all({ [Q]: said({}, 'b'.repeat(64)) }), '--artifact', f);
  no(/not built by release run 7/, all({ [Q]: [] }), '--artifact', f);
  no(/is not there/, all(), '--artifact', path.join(dir, 'nothing.zip'));
  no(/is failure/, all({ [JOBS]: jobs(job(RELEASE.job, { conclusion: 'failure' }), job(FILES_JOB)) }), '--artifact', f);
});

test('the players layer goes only on the image this run built, and only when its job succeeded', () => {
  const { no, yes } = repo;
  const img = (rev, r) => ({ config: { Labels: { 'org.opencontainers.image.revision': rev, [RUN_LABEL]: r } } });
  const A2 = 'actions/runs/7/attempts/2/jobs', D = 'docker ' + IMAGE;
  const all = (x) => ({ ...good(), [D]: { 'linux/amd64': img(sha, '7/2'), 'linux/arm64': img(sha, '7/2') }, [A2]: jobs(job(IMAGE_JOB)), ...x });
  yes(all(), '--image', IMAGE);
  yes(all({ [D]: img(sha, '7/2') }), '--image', IMAGE);
  no(/is failure/, all({ [A2]: jobs(job(IMAGE_JOB, { conclusion: 'failure' }), job(FILES_JOB)) }), '--image', IMAGE);
  const wrong = (a, b) => all({ [D]: { 'linux/amd64': img(sha, '7/2'), 'linux/arm64': img(a, b) } });
  no(/was not built by/, wrong(other, '7/2'), '--image', IMAGE);
  no(/was not built by/, wrong(sha, '6/1'), '--image', IMAGE);
  no(/was not built by/, wrong(undefined, undefined), '--image', IMAGE);
  no(/mixes two builds/, wrong(sha, '7/1'), '--image', IMAGE);
  no(/lists no image/, all({ [D]: {} }), '--image', IMAGE);
  no(/names no digest/, all(), '--image', 'ghcr.io/x/y:9.9.9');
});

test('what is made on the release computer is written down with its commit, run and digest', () => {
  const { yes, no } = repo;
  const a = path.join(TMP, 'app.apk'), b = path.join(TMP, 'other.vpkg'), out = path.join(TMP, 'built-from.json');
  fs.writeFileSync(a, 'apk'); fs.writeFileSync(b, 'vpkg');
  yes(good(), '--record', out, a, '--version-only', b);
  const r = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepEqual([r.tag, r.commit, r.release_run], [tag, sha, 7]);
  assert.deepEqual(r.files.map((f) => [f.name, /from this commit/.test(f.source)]), [['app.apk', true], ['other.vpkg', false]]);
  assert.equal(r.files[0].sha256, sha256('apk'));
  no(/needs/, good(), '--record', out);
});

test('a checkout with a file changed, deleted, added, hidden or ignored in a build folder is not the commit', () => {
  const { dir, g, no, yes } = repo;
  const at = (f) => path.join(dir, f);
  const put = (f, t = 'x') => { fs.mkdirSync(path.dirname(at(f)), { recursive: true }); fs.writeFileSync(at(f), t); };
  const back = () => { g('checkout', '-q', '--', '.'); yes(good()); };
  // The known local files and build output are not inputs.
  for (const f of ['android/build/x', 'android/local.properties', 'roku/node_modules/x', 'native/sub/__pycache__/x', 'server/run.log']) put(f);
  yes(good());
  for (const f of ['server/b.js', 'android/app/src/B.kt', 'top.gradle', 'new-folder/x']) { put(f); no(/not the commit/, good()); fs.rmSync(at(f)); }
  for (const f of ['Dockerfile', 'roku/manifest', 'server/a.js']) { fs.rmSync(at(f)); no(/not the commit/, good()); no(/not the commit/, good(), '--commit'); back(); }
  fs.rmSync(at('roku'), { recursive: true }); no(/not the commit/, good()); back();
  put('server/a.js', '2\n'); no(/not the commit/, good()); back();
  for (const f of ['native/node_modules/x', 'android/app/src/extra.log']) { put(f); no(/a build would still pick them up/, good()); fs.rmSync(at(f)); fs.rmSync(at('native/node_modules'), { recursive: true, force: true }); }
  for (const flag of ['assume-unchanged', 'skip-worktree']) {
    g('update-index', '--' + flag, 'server/a.js'); put('server/a.js', '3\n');
    no(/told to ignore changes/, good());
    g('update-index', '--no-' + flag, 'server/a.js'); back();
  }
  put('server/a.js', '2\n'); g('commit', '-qam', 'two'); no(/this checkout is/, good());
});

test('the files finalize-release.sh makes in the checkout are ones its own check does not refuse', () => {
  // 3.6.0: ScreenTinker.apk.version was not ignored, so the script stopped on a file it had just written.
  const root = require('node:path').join(__dirname, '..', '..');
  const script = require('node:fs').readFileSync(`${root}/scripts/finalize-release.sh`, 'utf8');
  const made = /^cleanup\(\) \{.*?rm -f ([^;]+);/m.exec(script)[1].replace(/\$VERSION/g, '9.9.9').split(/\s+/)
    .map((f) => f.replace(/"/g, '')).filter((f) => f && !f.includes('$'));
  assert.ok(made.includes('ScreenTinker.apk.version') && made.includes('screentinker-9.9.9.built-from.json'), made.join(' '));
  const seen = made.filter((f) => require('node:child_process').spawnSync('git', ['check-ignore', '-q', '--no-index', f], { cwd: root }).status !== 0);
  assert.deepEqual(seen, []);
});
