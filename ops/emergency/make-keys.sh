#!/usr/bin/env bash
# Makes the three offline keys, or checks a backup of them. Run it in your own terminal: age asks for the passphrases.
#   make-keys.sh make [folder]     three new keys (never overwrites)
#   make-keys.sh check [folder]    open each key and prove it matches its public half (point it at a USB copy too)
#   make-keys.sh paper <file.png>  check a photo or scan of a printed QR code
# A private key is only ever written encrypted.
# Back from paper: scan both codes with a phone, take off the "1:" and "2:", join them (1 first), and:
#   base64 -d joined.txt > NAME.key.age      (or type in the text printed under the codes: that IS NAME.key.age)
set -euo pipefail
umask 077
die() { echo "make-keys: $*" >&2; exit 1; }
for t in openssl age qrencode convert; do command -v "$t" >/dev/null || die "please install $t"; done
CMD=${1:-} DIR=${2:-$HOME/.config/screentinker/emergency}
NAMES=(emergency release spare-release)
page() {  # one Letter page per key: its name, two small QR codes that a phone photo can read, and the text to type as a last resort
  local n=$1 t h w; t=$(base64 -w0 "$DIR/$n.key.age"); h=$(( (${#t} + 1) / 2 )); w=$(mktemp -d)
  qrencode -l M -s 10 -m 4 -o "$w/1.png" <<<"1:${t:0:h}"; qrencode -l M -s 10 -m 4 -o "$w/2.png" <<<"2:${t:h}"
  convert -size 1700x2200 xc:white \( "$w/1.png" -filter point -resize 800x800 \) -gravity northwest -geometry +40+330 -composite \
    \( "$w/2.png" -filter point -resize 800x800 \) -geometry +860+330 -composite -fill black -pointsize 70 -annotate +80+80 "ScreenTinker key: $n" \
    -pointsize 30 -annotate +80+190 "Made $(date +%F). Encrypted: useless without its passphrase. NEVER write the passphrase here." \
    -font DejaVu-Sans-Mono -pointsize 28 -annotate +200+1300 "$(cat "$DIR/$n.key.age")" -units PixelsPerInch -density 200 "$DIR/$n.page.png"
  rm -r "$w"
}
scan() {  # picture -> the encrypted key; tries a few sizes, since a sharp photo of print is often too big for the reader
  local o t a b
  for o in "100%" "60%" "40%" "28%" "20%"; do
    t=$(convert "$1" -auto-orient -colorspace Gray -resize "$o" -normalize png:- | zbarimg -q --raw png:- 2>/dev/null) || true
    a=$(sed -n 's/^1://p' <<<"$t" | head -1) b=$(sed -n 's/^2://p' <<<"$t" | head -1)
    if [[ $a && $b ]] && base64 -d <<<"$a$b" 2>/dev/null; then return 0; fi
  done
  for o in python3 "$HOME/Downloads/EZ-CorridorKey-main/.venv/bin/python"; do
    "$o" -I -c 'import cv2' 2>/dev/null && { "$o" -I "$(dirname "$0")/read-page.py" "$1"; return; }
  done; return 1
}
opens() {  # encrypted file, public key: is this really the private half?
  local got; got=$(age -d "$1" | openssl pkey -pubout) || return 1
  [[ $got == "$(cat "$2")" ]]
}
case $CMD in
  make)
    for n in "${NAMES[@]}"; do [[ ! -e $DIR/$n.key.age && ! -e $DIR/$n.pub ]] || die "$n already exists in $DIR, nothing changed"; done
    mkdir -p "$DIR"
    for n in "${NAMES[@]}"; do
      echo; echo "=== $n: choose its passphrase (typed twice, not shown)"
      key=$(openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256)
      printf '%s\n' "$key" | age -p -a -o "$DIR/$n.key.age" || { rm -f "$DIR/$n.key.age"; die "$n was not made; run 'make' in a new folder"; }
      printf '%s\n' "$key" | openssl pkey -pubout -out "$DIR/$n.pub"; key=
      page "$n"
      read -rp "$n made. Write its passphrase on paper NOW, then press Enter: the screen is wiped. " _ </dev/tty
      printf '\033[H\033[2J\033[3J'
    done
    echo; echo "All three are in $DIR. Now run: make-keys.sh check" ;;
  check)
    bad=0
    for n in "${NAMES[@]}"; do [[ -f $DIR/$n.key.age ]] || { echo "$n: not in this folder, skipped"; continue; }
      echo "=== $n"; if opens "$DIR/$n.key.age" "$DIR/$n.pub"; then echo "$n: GOOD"; else echo "$n: FAILED"; bad=1; fi; done
    exit $bad ;;
  paper) command -v zbarimg >/dev/null || die "please install zbar-tools"; [[ -f ${2:-} ]] || die "which picture?"
    DIR=${3:-$HOME/.config/screentinker/emergency}; t=$(scan "$2") || die "could not read both codes. Lay the page flat, light it evenly, fill the picture with it, nothing else in view"
    for n in "${NAMES[@]}"; do [[ $t == "$(cat "$DIR/$n.key.age" 2>/dev/null)" ]] && { echo "GOOD: this is the $n key, readable and complete"; exit 0; }; done
    die "readable, but it matches none of the keys in $DIR" ;;
  *) sed -n '2,6p' "$0" | sed 's/^# \{0,1\}//' ;;
esac
