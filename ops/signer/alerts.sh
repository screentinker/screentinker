#!/usr/bin/env bash
# Mail the signer's alerts (too many customers changed at once, a screen renamed across customers, ...). Run every minute by root
# on the host, outside both containers. The place it stopped is only moved on when the mail was handed over, so nothing is lost.
set -u
SIGNER="${SIGNER:-docker exec screentinker-signer node /app/signer.js}"; STATE="${STATE:-/var/lib/st-signer-alerts}"; NOTIFY="${NOTIFY:-/opt/screentinker/notify-email.sh}"
now=$(date +%s); read -r seen down 2>/dev/null < <(cat "$STATE" 2>/dev/null) || { seen=0; down=0; }
if ! all=$(timeout 20 $SIGNER alerts 2>/dev/null); then
  # Screens keep playing what they have, but nothing new gets signed. Once a day while it lasts.
  [ $((now - ${down:-0})) -ge 86400 ] && "$NOTIFY" "[ScreenTinker signer] not answering" "The signer on $(hostname) does not answer. New playlists are not being signed." && echo "$seen $now" > "$STATE"
  exit 0
fi
[ "$all" = none ] && all=""
total=$(printf '%s' "$all" | grep -c '')
[ "$total" -lt "$seen" ] && seen=0            # a new or restored signer starts its list again
if [ "$total" -gt "$seen" ]; then
  new=$(printf '%s\n' "$all" | tail -n +$((seen + 1)))
  "$NOTIFY" "[ScreenTinker signer] $((total - seen)) alert(s)" "$(printf '%s\n' "$new" | head -40)" || exit 1
fi
echo "$total 0" > "$STATE"
