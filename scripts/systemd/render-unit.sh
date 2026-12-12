#!/usr/bin/env bash
# Render a unit template from scripts/systemd: render-unit.sh <template> KEY=value ... > out
# Every @KEY@ is replaced by its value; @ENV@ takes one Environment= line per KEY=value in $UNIT_ENV
# (newline-separated) and disappears when that is empty. Values must not contain '|' or newlines.
set -euo pipefail
tpl="$1"; shift
[ -f "$tpl" ] || { echo "render-unit.sh: no template $tpl" >&2; exit 1; }
args=()
for kv in "$@"; do
  k="${kv%%=*}"; v="${kv#*=}"
  case "$v" in *'|'*) echo "render-unit.sh: '|' not allowed in $k" >&2; exit 1;; esac
  args+=(-e "s|@${k}@|${v}|g")
done
env_lines=""
while IFS= read -r line; do
  [ -n "$line" ] && env_lines="${env_lines}Environment=${line}\n"
done <<< "${UNIT_ENV:-}"
# Drop the template's own comment header (lines before [Unit]); render the rest.
sed -n '/^\[Unit\]/,$p' "$tpl" | sed "${args[@]}" | awk -v env="$env_lines" '
  /^@ENV@$/ { if (env != "") printf "%s", env; next } { print }'
