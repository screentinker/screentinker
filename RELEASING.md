# Releasing ScreenTinker

`VERSION` (repo root) is the single source of truth the server reports at runtime.
Cutting a release is three steps.

## 1. Bump + tag

First, write the user-facing notes. Add an entry for the new version at the TOP of
`release-notes.json`: 3-5 plain-language bullets aimed at an operator, no issue
numbers, no internals. These are what the app shows in the "What's new" panel and
under Settings → About — they are NOT the changelog, which is written for whoever
touches the code next. `test/release-notes.test.js` fails the build if the version
in `VERSION` has no entry, so this cannot be skipped by accident. A release that is
more than a list of changes (a security release, a community gift) can also carry a
title, a type badge, an introduction, highlights and an availability note: see
[Release notes (What's new) format](#release-notes-whats-new-format) below.

```bash
scripts/bump-version.sh X.Y.Z        # or: major | minor | patch
```

Syncs `VERSION`, `server/package.json` (+lockfile), the android `versionName` /
`versionCode`, and the tizen widget version in one commit, then creates an
annotated tag `vX.Y.Z`. It does NOT push - it prints the push command. Requires a
clean working tree.

## 2. Push (this publishes the release)

```bash
git push origin main && git push origin vX.Y.Z
```

Pushing the tag fires `.github/workflows/release.yml`:

- **verify** - refuses to publish if the tag does not match `VERSION`.
- **test** - the unit suite, and **Release security checks** - `npm run security:gate` on the tagged
  commit, compared with the release before.
- **CI passed for this commit** - waits for the CI run of the tagged commit itself and needs its
  **ScreenTinker Security Gate** to be green. A later push to `main` cancels that run: re-run it
  (`gh run rerun <id>`), then the failed jobs here.
- **Release Verification** - succeeds only when the four above did. Nothing is published
  without it (`docs/security-gate.md`).
- **artifacts** - builds the source tarball (bundling the unsigned Tizen `.wgt`)
  and creates the GitHub Release with generated notes.
- **docker** - builds a multi-arch (amd64 + arm64) image and pushes
  `ghcr.io/screentinker/screentinker:X.Y.Z` and `:latest`.

`artifacts` and `docker` are independent jobs: a docker (arm64/QEMU) failure does
not block the GitHub Release and can be re-run on its own. Nothing here deploys to
production.

## 3. Finalize (adds the signed APK and signs the player packages)

The Android signing keystore stays off CI, so the signed apk and the complete
(apk + wgt) tarball are assembled locally, then uploaded to the release:

```bash
KEYSTORE_PASSWORD=... KEY_PASSWORD=... scripts/finalize-release.sh
```

It starts with `scripts/release-gate.js`: this checkout must be the tag, with no file changed, deleted
or added (keep your own notes outside it, or list them in `.git/info/exclude`), and the tag's own release
run must have passed **Release Verification**. There is no switch to skip that. What CI built is signed
only when its own job succeeded and GitHub's signed provenance names this commit, tag and run.
A failed **docker** job does not hold up the files: only the last step, the players image, waits for
it. Re-run that job, then this script. If the **artifacts** job failed at the provenance, re-run
it first: it replaces its files on the release, unless this script has already run. Then
it builds the signed APK, pulls the CI-built unsigned `.wgt` back from the
release, assembles a complete tarball (source + `ScreenTinker.apk` +
`ScreenTinker.wgt` at the root, where `/download/apk` resolves the apk after
extraction), and uploads the apk + complete tarball.

It also signs the Pi, LG and BrightSign packages with the offline release key and asks for its passphrase once
(`KEY_DIR` = the folder with `release.key.age`). Before that it rebuilds what CI made from the tag and compares every
file. Run `npm ci` in `server/` first. A Windows installer in `native/dist/` is signed too. One that is built later:

```bash
node scripts/release-gate.js || exit 1     # on the tag, before signing: the same question finalize asks
ops/release-key.sh update native/dist/ScreenTinker-Setup-X.Y.Z.exe win X.Y.Z
gh release upload vX.Y.Z native/dist/ScreenTinker-Setup-X.Y.Z.exe native/dist/ScreenTinker-Setup-X.Y.Z.exe.sig.json
```

Last, it pushes a **players layer** over the image tags CI published
(`docker/Dockerfile.players`): the signed `ScreenTinker.apk` (+ `.version`), the
`.wgt` and both `.ipk` builds go into `/app/player-dist`, so `/download` works on a
fresh Docker install with nothing mounted. Same tags (`:X.Y.Z`, plus `:latest` for a
final release) and platforms (amd64 + arm64) as the docker job; it builds on the CI
image by digest, so re-running finalize does not stack layers. It then checks the
pushed manifest and the file sizes inside the pushed image. It needs `docker buildx`
and `docker login ghcr.io` with a token that can write packages; without them, or with
`FINALIZE_SKIP_IMAGE=1`, it prints why and skips (the release assets are already done).
Until it runs, the published image serves no players.

## What a release contains

Each release carries these as standalone assets AND bundled in the tarball:

- `screentinker-X.Y.Z.tar.gz` - server + frontend source + apk + wgt at the root
- `ScreenTinker.apk` - signed Android player
- `ScreenTinker.wgt` - Tizen TV web app (unsigned; see [tizen/README.md](tizen/README.md))
- `ghcr.io/screentinker/screentinker:X.Y.Z` + `:latest` - Docker image, with the
  player files in `/app/player-dist` once finalize has run

## Release notes (What's new) format

Each entry in `release-notes.json` (newest first) is shown on the dashboard in the
"What's new" panel the first time someone signs in after an upgrade, and in full under
Settings → About. `/api/release-notes` passes entries through unchanged. The rules are
enforced by `server/test/release-notes.test.js` (via `validateEntry` in
`server/lib/release-notes.js`), on every entry and on the example below.

| Field | Required | Rule |
|---|---|---|
| `version` | yes | `X.Y.Z` or `X.Y.Z-tag`, unique |
| `date` | yes | release date, `YYYY-MM-DD` |
| `notes` | yes | 1 to 8 strings, each at most 300 chars |
| `type` | no | `standard`, `security` or `community-gift`. `security` and `community-gift` show a small badge; `standard` is the same as leaving it out |
| `title` | no | at most 80 chars, shown above everything else |
| `intro` | no | at most 400 chars, one short paragraph |
| `highlights` | no | 1 to 4 objects: `name` (at most 60), `description` (at most 240), optional `link` |
| `availability` | no | at most 200 chars, shown as a labelled note ("Availability: ...") |

All text is plain text, rendered with `textContent`: no markup (`<b>`), no line breaks,
no issue numbers (`#123`), no backticks. A `link` is `https://...`, a path on the
server (`/docs/x`, never `//host`) or a dashboard route (`#/settings`); no spaces,
quotes or backslashes. Any other field is rejected, so a typo fails the build
instead of silently not showing.

`notes` stays required even when highlights carry the headline: a dashboard cached
from before these fields existed shows only `notes`, so they must still make sense on
their own. When highlights are present the panel heads the notes "Also in this
release". Order on screen: badge and title, intro, highlights, availability, notes.

```json
{
  "version": "9.9.0",
  "date": "2026-12-24",
  "type": "community-gift",
  "title": "Two new plugins, as a gift to the community",
  "intro": "This release ships two optional plugins for self-hosted servers. Both are free, open source and off until you enable them.",
  "highlights": [
    {
      "name": "TimeTinker",
      "description": "A digital time capsule: people leave messages by scanning a QR code, and they are revealed on your screens on the date you choose.",
      "link": "https://github.com/screentinker/screentinker/blob/main/plugins/timetinker/README.md"
    },
    {
      "name": "HolidayTinker",
      "description": "Seasonal experiences for your screens, starting with Christmas: a countdown, a decorated tree, a fireplace and games guests join from their phones."
    }
  ],
  "availability": "Self-hosted and local installations only. Not enabled on ScreenTinker Cloud.",
  "notes": [
    "Both plugins are off by default. An administrator turns them on under Admin > Plugins."
  ]
}
```

## One-time / occasional

- **ghcr visibility:** new packages default to private. Set the package Public
  once (Repo -> Packages -> `screentinker` -> Package settings -> Change
  visibility -> Public) so anonymous `docker pull` works.
- **Self-hosters upgrade** with `scripts/upgrade.sh [vX.Y.Z]` (see the README).
