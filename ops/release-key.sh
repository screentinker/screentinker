#!/usr/bin/env bash
# Everything the offline RELEASE key signs. Run it on your own computer with KEY_DIR pointing at the folder that holds the locked keys.
#   release-key.sh update <file> <pi|win> <version>   a player package -> <file>.sig.json, to put beside it on the server
#   release-key.sh signer <pub.pem> [cert.json]       approve a signer by its public key
#   release-key.sh widget-code <list.json> [out]      our own widget code (list from: node ops/widget-code/build.js list.json)
# It says what it is about to sign, asks for the passphrase, and checks its own work before writing anything.
# SPARE=1 signs with the spare release key: only after `emergency.sh cancel-release-key`.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
die() { echo "release-key: $*" >&2; exit 1; }
for t in openssl age jq xxd; do command -v "$t" >/dev/null || die "please install $t"; done
NAME=release PUB=$HERE/../signer/release.pub; if [[ ${SPARE:-} == 1 ]]; then NAME=spare-release PUB=$HERE/../signer/spare.pub; fi
KEY=${KEY_DIR:-$HOME/.config/screentinker/emergency}/$NAME.key.age
CMD=${1:-} FILE=${2:-}
case $CMD in update|signer|widget-code) ;; *) sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;; esac
[[ -f $FILE ]] || die "no such file: ${FILE:-(none given)}"
case $CMD in
  update) [[ ${3:-} == pi || ${3:-} == win ]] || die "pi or win?"; [[ ${4:-} =~ ^[0-9]+\.[0-9]+\.[0-9]+([~-][0-9A-Za-z.]+)?$ ]] || die "which version? (3.6.0)"
    case $3:$FILE in pi:*.deb|win:*.exe|win:*.msi) ;; *) die "$FILE does not look like a $3 package" ;; esac
    if [[ $3 == pi ]] && command -v dpkg-deb >/dev/null; then v=$(dpkg-deb -f "$FILE" Version) || die "cannot read $FILE"; [[ $v == "$4" ]] || die "the package says it is version $v, not $4"; fi
    sha=$(sha256sum "$FILE" | cut -d' ' -f1); LABEL=st-update/1 OUT=$FILE.sig.json WHAT="the $3 player $4, sha256 $sha"
    M=$(jq -cn --arg k "$3" --arg v "$4" --arg s "$sha" '{v:1,kind:$k,version:$v,sha256:$s}') ;;
  signer) openssl pkey -pubin -in "$FILE" -noout 2>/dev/null || die "$FILE is not a public key"
    id=$(openssl pkey -pubin -in "$FILE" -outform DER | sha256sum | cut -c1-16); LABEL=st-signer-cert/1 OUT=${3:-cert.json}
    WHAT="the signer with id $id. Every hosted screen will believe what it signs. Compare this id with the one on the server"
    M=$(jq -cn --rawfile p "$FILE" '{pub:$p}') ;;
  widget-code) jq -e '.v == 1 and (.at|type) == "number" and (.scripts|length) > 0' "$FILE" >/dev/null || die "$FILE is not a widget code list"
    LABEL=st-widget-code/1 OUT=${3:-$HERE/../server/widget-code.json} WHAT="$(jq '.scripts|length' "$FILE") scripts as our own widget code, list made $(jq -r '.at/1000|floor|todate' "$FILE")"
    M=$(cat "$FILE") ;;
esac
[[ -f $KEY ]] || die "no key at $KEY: set KEY_DIR"
echo "About to sign with the $NAME key:"; echo "  $WHAT"
read -rp "Sign it? (yes/no) " a; [[ $a == yes ]] || die "nothing signed"
key=$(age -d "$KEY") || die "wrong passphrase, nothing signed"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
printf '%s\n%s' "$LABEL" "$M" > "$T/text"
# Straight into openssl: the key is never on the disk.
openssl dgst -sha256 -sign <(printf '%s\n' "$key") -out "$T/der" "$T/text"; key=
openssl dgst -sha256 -verify "$PUB" -signature "$T/der" "$T/text" >/dev/null || die "this key does not match $PUB, nothing written"
# openssl writes DER; players take the plain 64 bytes (r then s, 32 each).
sig=$(openssl asn1parse -inform DER -in "$T/der" | awk -F: '/INTEGER/ { h=$NF; sub(/^00/, "", h); while (length(h) < 64) h = "0" h; printf "%s", h }' | xxd -r -p | base64 -w0)
printf '%s' "$M" > "$T/m"; jq -cn --rawfile m "$T/m" --arg s "$sig" '{manifest:$m,sig:$s}' > "$T/out"
cat "$T/out" > "$OUT"; echo "Signed: $OUT"
