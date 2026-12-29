#!/usr/bin/env python3
"""Puts one set of PUBLIC keys into every player, the signer and the lock relay, so they can never differ.
  set-player-keys.py FOLDER     FOLDER holds emergency.pub, release.pub and spare-release.pub (ops/emergency/make-keys.sh)
A fork uses it with its own keys. Never reads or needs a private key."""
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NAMES = ("emergency", "release", "spare-release")
PLAYERS = ("native/screentinker_native/trust/keys.py", "android/app/src/main/java/com/remotedisplay/player/trust/TrustKeys.kt", "tizen/js/trust.js", "webos/js/trust.js", "roku/source/lib/trustkeys.brs")
COPIES = {"signer/release.pub": 1, "signer/spare.pub": 2, "ops/lock-relay/emergency.pub": 0, "ops/lock-relay/spare.pub": 2}
KEY = re.compile(r"MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE[A-Za-z0-9+/\s]{86,90}==")


def main(folder):
    keys = []
    for n in NAMES:
        with open(os.path.join(folder, n + ".pub"), encoding="ascii") as f:
            text = f.read()
        b64 = re.sub(r"-----[^-]+-----|\s", "", text)
        if "PRIVATE" in text or not KEY.fullmatch(b64) or subprocess.run(["openssl", "pkey", "-pubin", "-noout"], input=text.encode(), capture_output=True).returncode:
            sys.exit("%s.pub is not a P-256 public key" % n)
        keys.append(b64)
    if len(set(keys)) != 3:
        sys.exit("the three keys must differ")
    pem = ["-----BEGIN PUBLIC KEY-----\n%s\n%s\n-----END PUBLIC KEY-----" % (k[:64], k[64:]) for k in keys]
    out = {}
    for p in PLAYERS:
        with open(os.path.join(ROOT, p), encoding="utf-8") as f:
            text = f.read()
        if len(KEY.findall(text)) != 3:
            sys.exit("%s: expected exactly three keys, nothing changed" % p)
        n = iter(range(3))
        out[p] = KEY.sub(lambda m: (lambda i: "%s\n%s" % (keys[i][:64], keys[i][64:]) if "\n" in m[0] else keys[i])(next(n)), text)
    for p, i in COPIES.items():
        out[p] = pem[i] + "\n"
    for p, text in out.items():
        with open(os.path.join(ROOT, p), "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
    print("%d files now carry these keys" % len(out))


if __name__ == "__main__":
    main(sys.argv[1]) if len(sys.argv) == 2 else sys.exit(__doc__)
