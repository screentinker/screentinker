#!/usr/bin/env bash
# The owner's last-resort tool. Runs on the owner's own computer.
#
#   emergency.sh init                      make the key (age asks for a passphrase)
#   emergency.sh lock "why" ["since when"]  every hosted screen stops trusting the server, and goes back to the last
#                                          playlist from before then ("3 hours ago", "2026-12-24 08:00"; left out: 1 hour ago)
#   emergency.sh all-clear "why" <signer>  trust it again: <signer> = the clean signer's id, or "same"
#   emergency.sh freeze <customer id> "why" ["since when"]   lock ONE customer's screens, nobody else's
#   emergency.sh unfreeze <customer id> "why"   let that customer's screens listen again
#   emergency.sh cancel-release-key "why"       our main release key leaked: needs the SPARE release key
#   emergency.sh spare "who holds it"      a QR code to print that can ONLY lock, once
#   emergency.sh status                    what is in force, and how many screens applied it
#
# The key is stored only as emergency.key.age. It is decrypted straight into openssl, never onto the disk.
set -euo pipefail
umask 077
DIR=${EMERGENCY_DIR:-$HOME/.config/screentinker/emergency}
# One or more addresses, tried all of them. Self-hosted: LOCK_URL="https://your.relay" (ops/signer/README.md).
read -ra URLS <<<"${LOCK_URL:-https://lock.screentinker.com https://lock.bytetinker.com}"; URLS=("${URLS[@]%/}"); URL=${URLS[0]}
KEY=$DIR/emergency.key.age SPARE=${SPARE_KEY:-$DIR/spare-release.key.age} MAIN_PUB=${MAIN_PUB:-$DIR/release.pub} SCOPE=hosted LOG=$DIR/log.jsonl
die() { echo "emergency: $*" >&2; exit 1; }
for t in openssl age curl jq; do command -v "$t" >/dev/null || die "please install $t"; done

# openssl writes DER; players take the plain 64 bytes (r then s, 32 each).
raw_sig() { openssl asn1parse -inform DER | awk -F: '/INTEGER/ { h=$NF; sub(/^00/, "", h); while (length(h) < 64) h = "0" h; printf "%s", h }' | xxd -r -p | base64 -w0; }

make_note() {  # type, reason, signer, what the log calls it
  local last=0 prev="" serial id m sig key signer=$3 since=0
  [[ ${#2} -ge 5 ]] || die "say why (it goes in the record)"
  [[ -f $KEY ]] || die "no key here: run init first"
  key=$(age -d "$KEY") || die "wrong passphrase, nothing sent"
  if [[ -s $LOG ]]; then last=$(tail -n1 "$LOG" | jq .serial); prev=$(tail -n1 "$LOG" | tr -d '\n' | sha256sum | cut -d' ' -f1); fi
  serial=$(date +%s%3N); (( serial > last )) || serial=$((last + 1)); id=EM-$serial
  if [[ -n ${SINCE:-} ]]; then since=$(date -d "$SINCE" +%s%3N 2>/dev/null) || die "cannot read the time \"$SINCE\""; (( since < serial )) || die "that time is not in the past"; fi
  # Every note repeats the last clean signer that was named, so a screen that was off during that all-clear still learns it.
  if [[ $SCOPE == hosted && ( -z $signer || $signer == same ) && -s $LOG ]]; then signer=$(jq -r 'select(.type=="all-clear" and .signer!="same" and .signer!="") | .signer' "$LOG" | tail -n1); fi
  # Recorded BEFORE signing, so there is no such thing as an undocumented lock.
  jq -cn --arg at "$(date -u +%FT%TZ)" --argjson serial "$serial" --arg id "$id" --arg type "$4" --arg reason "$2" --arg signer "$3" --arg prev "$prev" --arg customer "${CUSTOMER:-}" \
    '{at:$at,serial:$serial,id:$id,type:$type,customer:$customer,reason:$reason,signer:$signer,prev:$prev}' >> "$LOG" || die "could not write the record, nothing sent"
  m=$(jq -cn --arg t "$1" --argjson s "$serial" --arg id "$id" --arg k "$signer" --argjson since "$since" --arg scope "$SCOPE" \
    '{v:1,type:$t,serial:$s,scope:$scope,id:$id} + (if $t == "retire-release" then {key:$k} else (if $scope == "hosted" and $k != "" and $k != "same" then {signer:$k} else {} end) + (if $since > 0 then {since:$since} else {} end) end)')
  sig=$(printf 'st-statement/1\n%s' "$m" | openssl dgst -sha256 -sign <(printf '%s\n' "$key") | raw_sig)
  NOTE=$(jq -cn --arg m "$m" --arg sig "$sig" '{m:$m,sig:$sig}')
  LINK=$URL/#$(printf '%s' "$NOTE" | base64 -w0 | tr '+/' '-_' | tr -d =)
}
send() {
  local out u ok=0
  for u in "${URLS[@]}"; do
    if out=$(curl -sS --max-time 20 -X POST --data-binary "$NOTE" "$u/v1/note" 2>&1) && jq -e .message <<<"$out" >/dev/null 2>&1; then ok=1; echo "$u: $(jq -r .message <<<"$out")"; else
      echo "$u: NOT SENT: $out"; echo "Open this on any phone or computer instead:"; echo "$u/#${LINK#*#}"; fi
  done
  (( ok )) || exit 1
}
case ${1:-} in
  init) [[ ! -e $KEY ]] || die "a key already exists in $DIR"; mkdir -p "$DIR"
    key=$(openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256)
    printf '%s\n' "$key" | openssl pkey -pubout -out "$DIR/emergency.pub"
    printf '%s\n' "$key" | age -p -o "$KEY" || { rm -f "$KEY" "$DIR/emergency.pub"; die "no key was made"; }
    echo "Public key:"; cat "$DIR/emergency.pub"; echo "On one line, for a self-hosted signer (own-lock):"; grep -v -- ----- "$DIR/emergency.pub" | tr -d '\n'; echo; echo "Now make the paper backup of $KEY and test restoring it." ;;
  lock) SINCE=${3:-}; make_note lock "${2:-}" "" lock; send ;;
  all-clear) [[ ${3:-} == same || ${3:-} =~ ^[0-9a-f]{16}$ ]] || die 'name the clean signer, or "same" if the old one is certainly safe'
    make_note unlock "${2:-}" "$3" all-clear; send ;;
  freeze|unfreeze) CUSTOMER=${2:-}; [[ $CUSTOMER =~ ^[A-Za-z0-9_-]{8,64}$ ]] || die "give the customer (organization) id from the dashboard"
    SCOPE=org:$(printf 'st-org/1\n%s' "$CUSTOMER" | sha256sum | cut -c1-16)
    if [[ $1 == freeze ]]; then SINCE=${4:-}; make_note lock "${3:-}" "" freeze; else make_note unlock "${3:-}" "" unfreeze; fi; send ;;
  cancel-release-key) KEY=$SPARE SCOPE=all; [[ -f $MAIN_PUB ]] || die "need the main release PUBLIC key at $MAIN_PUB"
    make_note retire-release "${2:-}" "$(openssl pkey -pubin -in "$MAIN_PUB" -outform DER | sha256sum | cut -c1-16)" cancel-release-key; send
    echo "Next: certify the signer again with the spare key, and ship a player with a new spare." ;;
  spare) command -v qrencode >/dev/null || die "please install qrencode"; make_note lock "${2:-}" "" spare-lock-printed
    out=$DIR/spare-$(jq -r .m <<<"$NOTE" | jq -r .id).png; qrencode -l M -s 8 -o "$out" <<<"$LINK"; echo "Print this, then delete it: $out"; echo "Used up after any later lock or all-clear: print a new one then." ;;
  status) for u in "${URLS[@]}"; do echo "$u"; curl -sS --max-time 20 "$u/v1/status" | jq . || true; done ;;
  *) sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//' ;;
esac
