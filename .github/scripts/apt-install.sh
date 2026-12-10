#!/usr/bin/env bash
# CI only: install Ubuntu packages with a bounded, retried download.
#
#   .github/scripts/apt-install.sh fail2ban ffmpeg
#
# ⚠️ WHY THIS EXISTS. On 2026-12-02 several "Unit test shard" jobs sat for 16-17 minutes in a plain
# `sudo apt-get update -qq && sudo apt-get install -y -qq fail2ban ffmpeg` (normally 15-50 s) with no
# output at all, because -qq hides every fetch line. The job page showed 20+ minutes and the shard
# was taken for a hung test; the test step had in fact been running for three minutes and was on
# schedule. With no timeout anywhere, a mirror that never answers would hold the runner for
# GitHub's default six hours.
#
# So: the network part (update + --download-only) runs under `timeout` and is retried, and its
# fetch lines are printed (-q, not -qq) so the next stall names the host it stalled on. The install
# itself then runs with --no-download and no timeout, because killing dpkg halfway through
# unpacking would leave the runner in a worse state than the stall did.
#
# DEB CACHE (.github/actions/apt-cached). The same mirror then failed jobs outright ("could not
# fetch in 3 attempts"), so the jobs no longer ask it at all when they can help it. With
# APT_DEB_CACHE=<dir> set:
#   - if <dir> holds a MANIFEST equal to this call's (runner image, arch, packages) and every file
#     in its SHA256SUMS matches, the packages are installed from <dir>/archives with the apt lists
#     saved in <dir>/lists, with no network at all;
#   - otherwise (miss, mismatch, corrupt file, or a failed offline install) the dir is emptied and
#     the retried download above fills it, then MANIFEST + SHA256SUMS are written. `save=true`
#     goes to $GITHUB_OUTPUT only on a true miss (the dir started empty): after a restored entry
#     failed, the key already exists and must not be re-saved from this run.
# The .debs are only valid for the image they were resolved against (they fill exactly the gaps
# in THAT image's installed set), which is why the image version is in both the cache key and the
# MANIFEST. SHA256SUMS is an integrity check (corruption, partial restore), not provenance: the
# run that downloads the files writes it. Without APT_DEB_CACHE the script behaves as before.
set -euo pipefail

if [ "$#" -eq 0 ]; then
  echo "usage: $0 package..." >&2
  exit 2
fi

APT_OPTS=(-o Acquire::Retries=3 -o Acquire::http::Timeout=30 -o Acquire::https::Timeout=30 -o DPkg::Lock::Timeout=120)
UPDATE_SECS=120
DOWNLOAD_SECS=180
ATTEMPTS=3

CACHE_DIR="${APT_DEB_CACHE:-}"
ARCHIVE_OPTS=()
RESTORED=0
if [ -n "$CACHE_DIR" ] && [ -d "$CACHE_DIR" ] && [ -n "$(ls -A "$CACHE_DIR" 2>/dev/null)" ]; then
  RESTORED=1
fi

all_installed() {
  local p
  for p in "$@"; do
    dpkg-query -W -f='${Status}\n' "$p" 2>/dev/null | grep -qx 'install ok installed' || return 1
  done
}

if all_installed "$@"; then
  echo "$* already installed on this runner image; nothing to do"
  exit 0
fi

# ⚠️ Some hosts on runner image ubuntu-26.04 20261207.23.1 boot with NO Ubuntu archive in their apt
# sources: `apt-get update` fetches packages.microsoft.com only, and both the deb cache and the
# mirror fail with "Unable to locate package fail2ban" (apt ignores cached lists for a source it
# has no entry for). Other hosts on the same image are fine. When no Ubuntu archive entry exists,
# add one (deb822, signed by the image's own ubuntu-archive-keyring) so either path can resolve.
ensure_ubuntu_sources() {
  if grep -rqsE 'ubuntu\.com|mirror\+file:' /etc/apt/sources.list /etc/apt/sources.list.d/; then
    return 0
  fi
  local codename keyring=/usr/share/keyrings/ubuntu-archive-keyring.gpg
  codename="$(. /etc/os-release && echo "${VERSION_CODENAME:-}")"
  if [ -z "$codename" ] || [ ! -s "$keyring" ]; then
    echo "::warning::no Ubuntu archive in the apt sources and no codename/keyring to add one; apt may not find $*"
    return 0
  fi
  echo "::warning::this runner has no Ubuntu archive in its apt sources; adding $codename main universe"
  sudo tee /etc/apt/sources.list.d/ci-ubuntu-archive.sources >/dev/null <<SRC
Types: deb
URIs: http://azure.archive.ubuntu.com/ubuntu/
Suites: $codename $codename-updates $codename-security
Components: main universe
Signed-By: $keyring
SRC
}
ensure_ubuntu_sources "$@"

if [ -n "$CACHE_DIR" ]; then
  MANIFEST="image=${ImageOS:-unknown}/${ImageVersion:-unknown} arch=$(dpkg --print-architecture) packages=$*"
  # The package lists are cached with the .debs. apt cannot be handed the .debs as files instead
  # (`apt-get install ./*.deb` with no lists stops at "Pathname to install is not absolute" on
  # upgraded base packages such as bsdutils), and with the lists of the run that downloaded them
  # apt resolves the very same set and finds every file already in archives/.
  CACHE_OPTS=(-o "Dir::State::Lists=$CACHE_DIR/lists/" -o "Dir::Cache::archives=$CACHE_DIR/archives/")
  if [ -s "$CACHE_DIR/MANIFEST" ] && [ -s "$CACHE_DIR/SHA256SUMS" ]; then
    if [ "$(cat "$CACHE_DIR/MANIFEST")" != "$MANIFEST" ]; then
      echo "::warning::apt deb cache is for '$(cat "$CACHE_DIR/MANIFEST")', not '$MANIFEST'; downloading instead"
    elif ! (cd "$CACHE_DIR" && sha256sum --quiet --strict -c SHA256SUMS); then
      echo "::warning::apt deb cache failed its checksums; downloading instead"
    else
      echo "installing $* from the apt deb cache (no network)"
      if sudo apt-get "${APT_OPTS[@]}" "${CACHE_OPTS[@]}" -qq -y install --no-download "$@" && all_installed "$@"; then
        exit 0
      fi
      echo "::warning::installing from the apt deb cache failed; repairing dpkg and downloading instead"
      sudo dpkg --configure -a || true
    fi
  elif [ -e "$CACHE_DIR" ]; then
    echo "apt deb cache at $CACHE_DIR is empty or incomplete; downloading"
  fi
  mkdir -p "$CACHE_DIR"
  sudo find "$CACHE_DIR" -mindepth 1 -delete
  mkdir -p "$CACHE_DIR/archives" "$CACHE_DIR/lists"
  ARCHIVE_OPTS=(-o "Dir::Cache::archives=$CACHE_DIR/archives/")
fi

attempt=1
while :; do
  echo "apt attempt $attempt/$ATTEMPTS: update (limit ${UPDATE_SECS}s), download $* (limit ${DOWNLOAD_SECS}s)"
  if sudo timeout "$UPDATE_SECS" apt-get "${APT_OPTS[@]}" -q update \
    && sudo timeout "$DOWNLOAD_SECS" apt-get "${APT_OPTS[@]}" "${ARCHIVE_OPTS[@]}" -q -y install --download-only "$@"; then
    break
  fi
  if [ "$attempt" -ge "$ATTEMPTS" ]; then
    echo "::error::apt could not fetch $* in $ATTEMPTS attempts (mirror stalled or unreachable). This is the runner's network, not the tests."
    exit 1
  fi
  echo "::warning::apt attempt $attempt stalled or failed; retrying"
  attempt=$((attempt + 1))
  sleep 10
done

sudo apt-get "${APT_OPTS[@]}" "${ARCHIVE_OPTS[@]}" -qq -y install --no-download "$@"

if [ -n "$CACHE_DIR" ]; then
  # Keep the .debs and the lists that resolved them, without apt's root-only lock and partial/
  # (they would break the cache save), hand the dir back to the runner user, record what it is for.
  if compgen -G "$CACHE_DIR/archives/*.deb" >/dev/null; then
    sudo find /var/lib/apt/lists -maxdepth 1 -type f ! -name lock -exec cp -t "$CACHE_DIR/lists/" {} +
    sudo rm -rf "$CACHE_DIR/archives/partial" "$CACHE_DIR/archives/lock"
    sudo chown -R "$(id -u):$(id -g)" "$CACHE_DIR"
    (cd "$CACHE_DIR" && find archives lists -type f -print0 | sort -z | xargs -0 sha256sum -- > SHA256SUMS)
    printf '%s\n' "$MANIFEST" > "$CACHE_DIR/MANIFEST"
    echo "apt deb cache filled: $(find "$CACHE_DIR/archives" -name '*.deb' | wc -l) .debs + lists, $(du -sh "$CACHE_DIR" | cut -f1)"
    if [ "$RESTORED" = 0 ] && [ -n "${GITHUB_OUTPUT:-}" ]; then echo "save=true" >> "$GITHUB_OUTPUT"; fi
  else
    sudo find "$CACHE_DIR" -mindepth 1 -delete
  fi
fi
