#!/usr/bin/env bash
# Send the emails the signer wrote (the browser check). The signer has no network, so the host fetches them. Started every minute by
# root, and looks every 5 seconds until the minute is over, so nobody waits long. A mail leaves the list only after it was handed over.
#   MAIL_FROM   the address they come from
#   SENDMAIL    a program that reads a finished message (sendmail, msmtp ...)
# ⚠️ Not through a mailbox the ScreenTinker server can open: it could read the links in "sent mail" and approve itself.
set -u
SIGNER="${SIGNER:-docker exec screentinker-signer node /app/signer.js}"; SENDMAIL="${SENDMAIL:-/usr/sbin/sendmail -t -i}"; FROM="${MAIL_FROM:?set MAIL_FROM}"; LAST="${LAST:-55}"
exec 9> "${LOCK:-/run/st-signer-mail.lock}"; flock -n 9 || exit 0
end=$((SECONDS + LAST))
while :; do
  while m=$(timeout 20 $SIGNER outbox-mail "$FROM" 2>/dev/null) && [[ "${m%%$'\n'*}" =~ ^[0-9a-f]{12}$ ]]; do
    printf '%s\n' "${m#*$'\n'}" | timeout 60 $SENDMAIL || { echo "the mail program refused; trying again in a minute" >&2; exit 1; }
    timeout 20 $SIGNER outbox-done "${m%%$'\n'*}" > /dev/null || exit 1
  done
  [ $((SECONDS + 5)) -lt "$end" ] || exit 0; sleep 5
done
