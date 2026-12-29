#!/usr/bin/env bash
# Everything the offline RELEASE key signs. Run it on your own computer with KEY_DIR pointing at the folder that holds the locked keys.
#   release-key.sh packages <version> <file>...       a release's player packages, one passphrase for all -> <file>.sig.json beside each
#   release-key.sh update <file> <kind> <version>     one player package. Kinds: pi, win, lg, lg-local, brightsign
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
CMD=${1:-}
case $CMD in packages|update|signer|widget-code) ;; *) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;; esac

# What gets signed: the text, the label in front of it, where the signature goes, and one line that says what it is.
MS=() LABELS=() OUTS=() WHATS=()
add() { LABELS+=("$1") MS+=("$2") OUTS+=("$3") WHATS+=("$4"); }

# The version a package says it is, read from the package itself: a signature must never call an old file a new one. Empty = cannot tell.
version_in() {
  case $1 in
    pi) if command -v dpkg-deb >/dev/null; then [[ $(dpkg-deb -f "$2" Package 2>/dev/null) == screentinker-pi ]] || die "$2 is not the Pi player"; dpkg-deb -f "$2" Version; fi ;;
    lg|lg-local) python3 -I - "$1" "$2" <<'PY' || die "$2 is not the LG app ($1)"
import io, re, sys, tarfile
kind, b, at = sys.argv[1], open(sys.argv[2], "rb").read(), 8
assert b[:8] == b"!<arch>\n"
while at + 60 <= len(b):
    name, size = b[at:at + 16].decode().strip().rstrip("/"), int(b[at + 48:at + 58])
    if name == "control.tar.gz":
        t = tarfile.open(fileobj=io.BytesIO(b[at + 60:at + 60 + size]))
        c = t.extractfile([m for m in t.getmembers() if m.name in ("control", "./control")][0]).read().decode()
        assert re.search(r"^Package: (\S+)", c, re.M)[1] == {"lg": "com.screentinker.player", "lg-local": "com.lg.app.signage"}[kind]
        print(re.search(r"^Version: (\S+)", c, re.M)[1]); sys.exit()
    at += 60 + size + size % 2
sys.exit(1)
PY
      ;;
    brightsign) python3 -I - "$2" <<'PY' || die "$2 is not the BrightSign player"
import re, sys, zipfile
z = zipfile.ZipFile(sys.argv[1]); names = z.namelist()
assert "autozip.brs" in names and "signed.html" in names
print(re.search(r'return "([^"]*)"\s*\'\s*ST_PACKAGE_VERSION', z.read("autorun.brs").decode())[1])
PY
      ;;
  esac
}
package() { # file kind version
  [[ -f $1 ]] || die "no such file: ${1:-(none given)}"
  [[ $3 =~ ^[0-9]+\.[0-9]+\.[0-9]+([~-][0-9A-Za-z.]+)?$ ]] || die "which version? (3.6.0)"
  local v sha; v=$(version_in "$2" "$1") || exit 1
  [[ -z $v || $v == "$3" ]] || die "$1 says it is version $v, not $3"
  sha=$(sha256sum "$1" | cut -d' ' -f1)
  add st-update/1 "$(jq -cn --arg k "$2" --arg v "$3" --arg s "$sha" '{v:1,kind:$k,version:$v,sha256:$s}')" "$1.sig.json" "the $2 player $3, sha256 $sha"
}
kind_of() {
  case $(basename "$1") in
    screentinker-pi_*_all.deb) echo pi ;; ScreenTinker-Setup-*.exe|ScreenTinker-Setup-*.msi) echo win ;; ScreenTinker.ipk) echo lg ;;
    com.lg.app.signage.ipk) echo lg-local ;; autorun.zip) echo brightsign ;; *) die "$1: not a player package this key signs" ;;
  esac
}
case $CMD in
  packages) VERSION=${2:-}; shift 2 || die "which version, which files?"; [[ $# -gt 0 ]] || die "which files?"
    # A file name that carries a version must carry this one: nothing inside an .exe tells us.
    for f in "$@"; do k=$(kind_of "$f") || exit 1; case $(basename "$f") in ScreenTinker-Setup-"$VERSION".*) ;; ScreenTinker-Setup-*) die "$f is not version $VERSION" ;; esac; package "$f" "$k" "$VERSION"; done ;;
  update) case ${3:-}:${2:-} in pi:*.deb|win:*.exe|win:*.msi|lg:*.ipk|lg-local:*.ipk|brightsign:*.zip) ;; *) die "a player package and its kind: pi, win, lg, lg-local or brightsign" ;; esac
    package "$2" "$3" "${4:-}" ;;
  signer) FILE=${2:-}; [[ -f $FILE ]] || die "no such file: ${FILE:-(none given)}"; openssl pkey -pubin -in "$FILE" -noout 2>/dev/null || die "$FILE is not a public key"
    id=$(openssl pkey -pubin -in "$FILE" -outform DER | sha256sum | cut -c1-16)
    add st-signer-cert/1 "$(jq -cn --rawfile p "$FILE" '{pub:$p}')" "${3:-cert.json}" "the signer with id $id. Every hosted screen will believe what it signs. Compare this id with the one on the server" ;;
  widget-code) FILE=${2:-}; [[ -f $FILE ]] || die "no such file: ${FILE:-(none given)}"
    jq -e '.v == 1 and (.at|type) == "number" and (.scripts|length) > 0' "$FILE" >/dev/null || die "$FILE is not a widget code list"
    add st-widget-code/1 "$(cat "$FILE")" "${3:-$HERE/../server/widget-code.json}" "$(jq '.scripts|length' "$FILE") scripts as our own widget code, list made $(jq -r '.at/1000|floor|todate' "$FILE")" ;;
esac
[[ -f $KEY ]] || die "no key at $KEY: set KEY_DIR"
echo "About to sign with the $NAME key:"; printf '  %s\n' "${WHATS[@]}"
read -rp "Sign it? (yes/no) " a; [[ $a == yes ]] || die "nothing signed"
key=$(age -d "$KEY") || die "wrong passphrase, nothing signed"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
for i in "${!MS[@]}"; do
  printf '%s\n%s' "${LABELS[i]}" "${MS[i]}" > "$T/text"
  # Straight into openssl: the key is never on the disk.
  openssl dgst -sha256 -sign <(printf '%s\n' "$key") -out "$T/der" "$T/text"
  openssl dgst -sha256 -verify "$PUB" -signature "$T/der" "$T/text" >/dev/null || die "this key does not match $PUB, nothing written"
  # openssl writes DER; players take the plain 64 bytes (r then s, 32 each).
  sig=$(openssl asn1parse -inform DER -in "$T/der" | awk -F: '/INTEGER/ { h=$NF; sub(/^00/, "", h); while (length(h) < 64) h = "0" h; printf "%s", h }' | xxd -r -p | base64 -w0)
  printf '%s' "${MS[i]}" > "$T/m"; jq -cn --rawfile m "$T/m" --arg s "$sig" '{manifest:$m,sig:$s}' > "$T/out$i"
done
key=
for i in "${!MS[@]}"; do cat "$T/out$i" > "${OUTS[i]}"; echo "Signed: ${OUTS[i]}"; done
