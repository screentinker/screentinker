# The security gate

One command decides whether a change is safe to merge and a commit is safe to release:

```bash
cd server && npm ci && npm run security:gate
```

It is the same command locally, on a pull request and in the release workflow. It needs Chrome, `jq`
and `git`, takes a few minutes, uses temporary databases and local stand-ins only, and needs no secret.

## What it checks

1. **The static scan** (`scripts/security-scan.js`) finds nothing new, and its list of known findings
   (`test/security-baseline.json`) has not grown.
2. **Every suite in `test/security-gate.json`** exists, runs, passes, skips nothing and has at least as
   many tests as recorded. A missing, empty, crashed or skipped suite is a failure. All ten areas below
   must be there.
3. **The manifest asks for no less than before.** See the next section.
4. **Every write handler has a class** (`test/handler-classes.json`), and a running server refuses it to
   a signed-out caller and to a viewer. "Not found" counts as a refusal only when an administrator who
   asks the same gets another answer. A handler where nobody does is named under `unproven` with the
   reason; there is none now, and a new one fails.
5. **The gate itself**: `test/security-gate.test.js` runs it, the CI job and the release check against
   what each must refuse.

## Compared with what

CI sets `GATE_BASE_REF`, and fails when it cannot:

| Run | Compared with |
| --- | --- |
| pull request, merge queue | the commit it is merged into |
| push to a branch | the commit before the push |
| release tag, run by hand, new branch | the release before |

A suite or an area that is gone, or a lower count, fails. If it is meant, write it down in
`reductions` in `test/security-gate.json`: `what` (the suite, or `area <id>`), `to` (the new count, 0 for
gone) and `reason`. Then the gate passes and prints it as **FOR A REVIEWER**, on the pull request and
again at the release. A new exception is printed the same way. The first manifest has nothing to be
compared with, and the gate says so.

Locally: `GATE_BASE_REF=origin/main npm run security:gate`.

The areas are a coverage index: they say where the tests for a subject are. What is tested is what the
suites assert; what is allowed on purpose is in the table under Exceptions.

| Area | OWASP ASVS 5.0.0 |
| --- | --- |
| `scan`: known dangerous patterns, workflows, release scripts | 1.2.1, 1.2.4, 1.2.5, 15.2.1 |
| `rendering`: supplied text is shown as text | 1.2.1, 1.2.3, 3.2.2, 3.4.3 |
| `authorization`: who may do what, asked at the server | 8.2.1, 8.3.1, 2.2.2 |
| `scoped-roles`: limited people stay in their folders | 8.2.2, 8.2.3 |
| `tenancy`: one organization never reaches another | 8.4.1, 8.2.2 |
| `approval`: nothing goes live past a required review | 2.3.1, 2.3.5 |
| `isolation`: active content stays in a sandbox | 3.2.1, 3.5.4 |
| `sessions`: sessions, tickets, pairing, enrolment | 7.4.1, 6.5.1, 6.3.1, 14.2.1, 16.2.5 |
| `outbound`: where the server connects, and what it costs | 1.3.6, 13.2.4, 2.4.1 |
| `hardening`: earlier security passes | 15.2.2, 16.5.1 |

The numbers are from ASVS 5.0.0 (30 May 2025) and say what an area is about. They are not a claim that
a requirement is met in full, or that ScreenTinker complies with ASVS.

## When you change something

- **A new POST, PUT, PATCH or DELETE handler:** add it to `test/handler-classes.json`. `public` needs a
  reason a reviewer can agree with; `self` is a person's own account; `read` changes nothing;
  `mutate`, `publish`, `privileged` (makes media, spends money, controls a screen, carries sound or
  picture) and `administrative` are never for a viewer. Then ask who may call it:
  `lib/page-access.js` and `lib/resource-scope.js` are where that is written down.
- **A new security test:** add its file to the area it belongs to, with its number of tests.
- **More tests in a listed suite:** `npm run security:gate -- --record-counts` raises the counts. It
  never lowers one: a lower number is an edit a reviewer sees.
- **Working on one area:** `npm run security:gate -- --area tenancy`. The result says `PARTIAL`.

## Exceptions

A finding is fixed, not recorded. The known findings are old debt: the list may shrink and the gate
refuses growth. If something is safe as it is:

- in the scan, `// security-ok(<rule>): <why it is safe>` on or above the line;
- for a test that cannot run, an entry in `exceptions` in `test/security-gate.json` with `suite`,
  `test`, `reason`, `scope`, `reviewer`, `covered_by` (another required suite, not the same one) and
  `review_by` (a real date; the gate fails after it).

`reviewer` names who is to answer for it. It is text in a file and approves nothing: the approval is a
code owner's review of the pull request, on GitHub, by somebody other than its author.

Some things look like exceptions and are the design. Each has a grantor, a limit and a test that nobody
else can grant it:

| Allowed on purpose | Who grants it | Where it stops | Test |
| --- | --- | --- | --- |
| Widgets with scripts | an editor, in their own workspace | a sandbox with no origin of ours | `widget-render-xss`, `widget-sandbox-isolation-setting` |
| Widget isolation off | the operator of a self-hosted server | refused and ignored on a hosted server | `widget-isolation-hosted` |
| Template plugins | a platform admin approves the exact files | the sandbox of the template | `templates-security-api`, `templates-sandbox-browser` |
| An AI server on the LAN | the operator, one exact host | that host only, metadata addresses never | `private-ai`, `ai-outbound-hops` |
| Ordinary files in a connected bucket | whoever connected it, by sharing the profile | the people the profile is shared with; never media ScreenTinker stored there | `storage-object-scope` |
| Media ScreenTinker stored in a bucket | nobody has to: it follows the owner | a workspace admin their workspace, an organization admin their organization, on every kind of profile | `storage-object-scope` |
| A recording's download link works without signing in | a member who may see the workspace's recordings | one recording, one minute, only in the browser and on the network it was made in, nothing without the file ([details](broadcast-docker.md#notes)) | `recording-link-access` |
| Commands that reach past the player | a workspace admin | editors and viewers are refused | `admin-only-commands` |

## Merging

The CI job **ScreenTinker Security Gate** (`.github/workflows/ci.yml`) succeeds only when the security
checks, the unit tests on both Node 22 versions, the boot smoke test, the licence and dependency check,
the API spec check and the player jobs all did. Failed, cancelled, skipped and missing all count as no.
It runs for every pull request, every push to a release branch and every merge group. Not in it, on
purpose: the Node 24 run, whose runtime sometimes aborts by itself.

The name is contractual: the ruleset requires it and `scripts/release-gate.js` looks it up. No other
workflow has a job of that name.

A temporary private fork of a GitHub security advisory shows no status checks and does not enforce branch
protection. A change prepared there has not passed this gate: run the command above, and let CI run on
the pull request in this repository before anything is released.

## Releasing

**Release Verification** (`.github/workflows/release.yml`) is the release's own check, about a tag. It
needs four jobs: the tag matches `VERSION`, the unit suite, the security checks compared with the release
before, and **CI passed for this commit**, which looks up the CI run of the tagged commit and waits for it.
So Android, Roku, Samsung, licences and the boot test are not run twice, and a release without them
is refused. A pull request's CI run does not count: it tested a merge, which is another commit.

The files and the Docker image both wait for it and not for each other:

| Failed | What is still good | What to do |
| --- | --- | --- |
| Release Verification, or a job it needs | nothing is published | fix it, or re-run the failed jobs |
| the files job | nothing may be signed | re-run it; it replaces its files unless the release is finalized |
| the Docker job | the files: they can be signed and uploaded | re-run it, then `finalize-release.sh` for the players image |

From a workstation, `scripts/finalize-release.sh` asks `scripts/release-gate.js` four times:

1. at the start: the checkout is the tag with nothing changed, deleted, added or hidden, the tag on GitHub
   is this commit, and the newest release run of this tag passed Release Verification;
2. before signing what CI built: each file's signed provenance names this commit, tag, workflow, run
   and attempt, and the files job of that attempt succeeded;
3. before the upload: the first question again, and `screentinker-<version>.built-from.json` with the commit,
   the run and the digest of every file made here;
4. before the players image: the base image, by digest, carries this commit and run in its labels, and
   the Docker job of that attempt succeeded.

TestFlight uploads wait for the same security checks, and `scripts/ios-testflight.sh` asks for the CI result
of the commit, wherever it runs. A result for another commit, tag, workflow or run does not count, and
nothing switches it off.

Not covered: store uploads made by hand (Samsung, LG, Roku, Amazon, Google), and whether a Windows
installer or Vega package built on another computer came from this commit. For those only the version is
checked, and the record says so. The image's labels are written by CI but are not signed. Someone who can
change the workflows on a release branch can change these rules: that is what code owner review is for.
