#!/usr/bin/env python3
"""Run by every player build: no package may carry the lab keys, whose private halves are on a test machine, and all players must
carry the SAME keys and lock addresses. Building from source with the published keys, or a fork with its own, passes.
ST_LAB_BUILD=1 lets a test build through."""
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FILES = ("native/screentinker_native/trust/keys.py", "tizen/js/trust.js", "webos/js/trust.js", "android/app/src/main/java/com/remotedisplay/player/trust/TrustKeys.kt", "roku/source/lib/trustkeys.brs")
URLS = {FILES[0]: "native/screentinker_native/trust/watch.py"}
COPIES = {"signer/release.pub": 1, "signer/spare.pub": 2, "ops/lock-relay/emergency.pub": 0, "ops/lock-relay/spare.pub": 2}
# The start of each lab key's own part: emergency, release, spare release.
LAB = ("EMGJoRA0icUqa3wRjLbqVizeBkl9y", "E8bkKe0nkmyJZeGtHt/E5jjqiy7R4", "ENGV3FPBNmBQnRnLA4TRCqlOpCUVK")


def read(path):
    with open(os.path.join(ROOT, path), encoding="utf-8") as f:
        return f.read()


def keys(text):
    return re.findall(r"MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE[A-Za-z0-9+/]{86}==", re.sub(r"\s", "", text))


def main():
    bad, seen = [], {}
    for path in FILES:
        if not os.path.exists(os.path.join(ROOT, path)):
            continue                    # the Docker image builds the Pi package from native/ alone
        text = read(path)
        k = keys(text)
        if len(k) < 3:
            bad.append("%s: expected an emergency key and two release keys, found %d keys" % (path, len(k)))
        if any(lab in x for x in k for lab in LAB) and os.environ.get("ST_LAB_BUILD") != "1":
            bad.append("%s still has a LAB key. Put the real public keys in, or set ST_LAB_BUILD=1 for a test build" % path)
        urls = re.findall(r"""["'](https://lock\.[a-z0-9.-]+)["']""", read(URLS.get(path, path)))
        seen[path] = (k, urls)
    # The signer checks with the release keys, the lock relay with the emergency key: a different one there would refuse everything.
    first = next(iter(seen.values()))[0] if seen else []
    for path, i in COPIES.items():
        if os.path.exists(os.path.join(ROOT, path)) and len(first) == 3 and keys(read(path)) != [first[i]]:
            bad.append("%s does not hold the same key as the players: run ops/set-player-keys.py" % path)
    if not seen:
        bad.append("no player source found under " + ROOT)
    if len({repr(v) for v in seen.values()}) > 1:
        bad.append("the players do not all carry the same keys and lock addresses:\n" + "\n".join("  %s: %d keys, %s" % (p, len(k), u) for p, (k, u) in seen.items()))
    for b in bad:
        print("check-player-keys: " + b, file=sys.stderr)
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
