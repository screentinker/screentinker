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
set -euo pipefail

if [ "$#" -eq 0 ]; then
  echo "usage: $0 package..." >&2
  exit 2
fi

APT_OPTS=(-o Acquire::Retries=3 -o Acquire::http::Timeout=30 -o Acquire::https::Timeout=30 -o DPkg::Lock::Timeout=120)
UPDATE_SECS=120
DOWNLOAD_SECS=180
ATTEMPTS=3

attempt=1
while :; do
  echo "apt attempt $attempt/$ATTEMPTS: update (limit ${UPDATE_SECS}s), download $* (limit ${DOWNLOAD_SECS}s)"
  if sudo timeout "$UPDATE_SECS" apt-get "${APT_OPTS[@]}" -q update \
    && sudo timeout "$DOWNLOAD_SECS" apt-get "${APT_OPTS[@]}" -q -y install --download-only "$@"; then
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

sudo apt-get "${APT_OPTS[@]}" -qq -y install --no-download "$@"
