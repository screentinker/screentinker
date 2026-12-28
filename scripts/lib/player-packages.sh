#!/bin/sh
# The player packages a release offers at /download/* (#634), for BOTH upgrade paths (#1171):
# scripts/upgrade.sh (operator-run) and scripts/updater/st-updater.sh (the admin "Update Now"
# button). Before, only upgrade.sh did this, so an instance updated from the dashboard kept
# offering the previous release's players.
#
#   player-packages.sh build        build the Raspberry Pi player .deb from this checkout
#   player-packages.sh fetch <tag>  download the packages attached to GitHub release <tag>
#
# Run from the checkout's root (the directory holding server/ and native/). Best effort: every
# problem is a warning and the exit status is 0, because the server runs fine without them.
#
# ⚠️ TRUST: this file lives in the checkout, which the app's user owns. The root-owned updater
# therefore runs it AS THAT USER (st-updater.sh as_owner), never as root, and never sources it:
# root executing a file the app could have rewritten would hand a compromised app root.
#
# POSIX sh, like st-updater.sh. Env: UPGRADE_RELEASE_REPO (owner/name; default from the origin
# remote, else screentinker/screentinker).

set -u

build_pi() {
  # #634: the .deb is not in git (native/dist/ is ignored), so a git install never had one and
  # `raspberry-pi-setup.sh --native` got a 404 from /download/pi.
  if ! command -v dpkg-deb >/dev/null 2>&1 || ! command -v rsync >/dev/null 2>&1; then
    echo "NOTE: dpkg-deb or rsync is missing, so the Raspberry Pi player package was not built (/download/pi)." >&2
    return 0
  fi
  if PI_DEB="$(native/packaging/linux/build-deb.sh 2>&1 | tail -1)" && [ -s "$PI_DEB" ]; then
    echo "==> Raspberry Pi player package: ${PI_DEB#"$PWD"/}"
  else
    echo "WARNING: could not build the Raspberry Pi player package; /download/pi will not offer it." >&2
  fi
}

# The packages the release carries (the signed Android APK and its version sidecar, the webOS .ipk,
# the Tizen .wgt, and the Windows/macOS/Pi installers when attached), into the places the server
# serves them from: the checkout root, as in the release tarball, and native/dist/.
#   - Each file is checked against the SHA-256 the release publishes, then moved into place; a file
#     it replaces is kept beside it as <name>.bak-pre-<tag>.
#   - The APK and its .version move together: a sidecar newer than the APK puts screens in a
#     reinstall loop, so the sidecar is only written when the APK is.
#   - A copy an operator keeps in DATA_DIR still wins (the server searches it first).
fetch_release() { # tag
  tag="$1"
  # The tag names files (<name>.bak-pre-<tag>) and goes into a URL: a plain release name only.
  case "$tag" in *[!A-Za-z0-9._-]*|.*|'') echo "WARNING: not a release tag: '$tag'" >&2; return 0 ;; esac
  for t in curl sha256sum node; do
    command -v "$t" >/dev/null 2>&1 || { echo "NOTE: $t is missing, so the player packages for $tag were not downloaded." >&2; return 0; }
  done
  repo="${UPGRADE_RELEASE_REPO:-$(git remote get-url origin 2>/dev/null \
    | sed -nE 's#^(https://github\.com/|git@github\.com:)##p' | sed -E 's#/$##; s#\.git$##' \
    | grep -E '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$' || true)}"
  repo="${repo:-screentinker/screentinker}"
  json="$(curl -fsSL --retry 2 -H 'Accept: application/vnd.github+json' \
    "https://api.github.com/repos/$repo/releases/tags/$tag")" || { echo "WARNING: could not read release $tag from $repo" >&2; return 0; }
  # name<TAB>destination<TAB>sha256:digest<TAB>url, the APK first so its sidecar can follow it.
  list="$(printf '%s' "$json" | node -e '
    let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
      const root = new Set(["ScreenTinker.apk", "ScreenTinker.apk.version", "ScreenTinker.ipk", "com.lg.app.signage.ipk", "ScreenTinker.wgt"]);
      const dist = /^(screentinker-pi_[^/]+_all\.deb|ScreenTinker-Setup-[^/]+\.exe|ScreenTinker-[^/]+\.dmg)$/;
      const all = JSON.parse(s).assets || [], names = new Set(all.map((a) => a.name)), sig = ".sig.json";
      const dest = (n) => (root.has(n) ? n : dist.test(n) ? "native/dist/" + n : n === "autorun.zip" && names.has(n + sig) ? "brightsign/" + n : "");
      // A package, then its release signature. autorun.zip is only wanted signed: the server makes the plain one itself.
      const to = (n) => (n.endsWith(sig) ? (dest(n.slice(0, -sig.length)) && dest(n.slice(0, -sig.length)) + sig) : dest(n));
      const rank = (n) => (n === "ScreenTinker.apk" ? 0 : n === "ScreenTinker.apk.version" ? 1 : n.endsWith(sig) ? 3 : 2);
      const out = all
        .filter((a) => /^sha256:[0-9a-f]{64}$/.test(a.digest || "") && to(a.name))
        .sort((a, b) => rank(a.name) - rank(b.name))
        .map((a) => [a.name, to(a.name), a.digest, a.browser_download_url, names.has(a.name + sig) ? "signed" : "plain"].join("\t"));
      process.stdout.write(out.join("\n"));
    });')" || { echo "WARNING: could not read the asset list of $tag" >&2; return 0; }
  if [ -z "$list" ]; then echo "==> Player packages: none attached to $tag yet"; return 0; fi
  echo "==> Player packages from $repo $tag"
  listfile="$(mktemp)" || { echo "WARNING: no temporary file; player packages not updated" >&2; return 0; }
  printf '%s\n' "$list" > "$listfile"
  tab="$(printf '\t')"
  apk_state=none
  while IFS="$tab" read -r name dest digest url signed; do
    [ -n "$name" ] || continue
    if [ "$name" = ScreenTinker.apk.version ] && [ "$apk_state" = failed ]; then
      echo "    $name: kept, because the APK was not replaced" >&2; continue
    fi
    # A Pi package built from this checkout is the same release; keep it rather than swap it, unless the release's own is signed:
    # screens that block unsigned content install only that one.
    case "$name" in *.deb) if [ -s "$dest" ] && [ "$signed" != signed ]; then echo "    $name: built from the checkout"; continue; fi ;; esac
    if ! mkdir -p "$(dirname "$dest")"; then
      echo "WARNING: cannot write $(dirname "$dest"); $name not updated" >&2
      [ "$name" = ScreenTinker.apk ] && apk_state=failed; continue
    fi
    tmp="$dest.new"
    if ! curl -fsSL --retry 3 -o "$tmp" "$url"; then
      rm -f "$tmp"; echo "WARNING: could not download $name; kept the current one" >&2
      [ "$name" = ScreenTinker.apk ] && apk_state=failed; continue
    fi
    if [ "sha256:$(sha256sum "$tmp" | cut -d' ' -f1)" != "$digest" ]; then
      rm -f "$tmp"; echo "WARNING: $name does not match the release checksum; kept the current one" >&2
      [ "$name" = ScreenTinker.apk ] && apk_state=failed; continue
    fi
    if [ -f "$dest" ] && cmp -s "$tmp" "$dest"; then
      rm -f "$tmp"; echo "    $name: already current"; continue
    fi
    if [ -f "$dest" ] && ! cp -p "$dest" "$dest.bak-pre-$tag"; then
      rm -f "$tmp"; echo "WARNING: could not back up $dest; $name not updated" >&2
      [ "$name" = ScreenTinker.apk ] && apk_state=failed; continue
    fi
    if ! mv -f "$tmp" "$dest"; then
      rm -f "$tmp"; echo "WARNING: could not put $name in place; kept the current one" >&2
      [ "$name" = ScreenTinker.apk ] && apk_state=failed; continue
    fi
    echo "    $name -> $dest"
  done < "$listfile"
  rm -f "$listfile"
}

case "${1:-}" in
  build) build_pi ;;
  fetch)
    [ -n "${2:-}" ] || { echo "usage: player-packages.sh fetch <tag>" >&2; exit 2; }
    fetch_release "$2" ;;
  *) echo "usage: player-packages.sh build | fetch <tag>" >&2; exit 2 ;;
esac
exit 0
