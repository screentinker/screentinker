"""Is this package a genuine ScreenTinker release? Run by the ROOT helper, and imported by the
Windows one. The server's own word is not enough: a hacked server would vouch for its own package.
  python3 -I check_update.py <pi|win> <sha256> <version> [state.json root-copy.json] < the server's answer
The last two let root honour a cancelled release key: the player's state holds the signed cancellation, which
is checked here, never believed, and then kept in a root-owned copy the player cannot remove."""
import json
import os
import re
import sys

if __name__ == "__main__":
    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
    import types
    pkg = types.ModuleType("screentinker_native")          # skip the package's own __init__
    pkg.__path__ = [os.path.dirname(os.path.dirname(os.path.abspath(__file__)))]
    sys.modules["screentinker_native"] = pkg
from screentinker_native.trust import p256                 # noqa: E402
from screentinker_native.trust.guard import live_keys      # noqa: E402
from screentinker_native.trust.keys import RELEASE         # noqa: E402


# ⚠️ Our releases carry no signature yet (docs: ops/signer/README.md, "Player updates"). While this is False, blocking alone does not
# make a Pi or a Windows PC demand one: it would refuse every update, and nobody could repair it from afar. A missing or wrong
# signature is logged. "require_signed_updates": true in the root-owned config demands it anyway. Turn this on in a release that is
# itself signed, never before.
RELEASES_ARE_SIGNED = False


def check(kind, sha256, version, answer, keys=RELEASE):
    s = answer.get("signature") if isinstance(answer, dict) else None
    if not isinstance(s, dict):
        return "the server sent no release signature"
    if not any(p256.verify("st-update/1\n", s.get("manifest"), s.get("sig"), k) for k in keys):
        return "not signed by the ScreenTinker release key"
    m = json.loads(s["manifest"])
    if m.get("kind") != kind or m.get("sha256") != sha256.lower() or (version is not None and m.get("version") != version):
        return "the signature is for a different package"
    return "ok"


def older(a, b):
    """Is version a older than b? X.Y.Z, or X.Y.Z~rcN / X.Y.Z-rcN which comes before X.Y.Z. Unreadable counts as older."""
    def key(v):
        num, _, pre = str(v).replace("~", "-").partition("-")
        nums = tuple(int(x) for x in num.split("."))
        return nums, not pre, [(x.isdigit(), int(x) if x.isdigit() else 0, x) for x in re.findall(r"\d+|[A-Za-z]+", pre)]
    try:
        return key(a) < key(b)
    except ValueError:
        return True


def required(state_path):
    """Blocking is on for this screen, by a signature, and our releases are signed: then an update must be a genuine release too. Read from the player's own
    state, which can only make this stricter. An update installed by hand on the device is not affected."""
    if not RELEASES_ARE_SIGNED:
        return False
    try:
        with open(state_path, encoding="utf-8") as f:
            t = json.load(f).get("trust")
        return bool(isinstance(t, dict) and t.get("enforce"))
    except (OSError, ValueError, AttributeError):
        return False


def keys_now(state_path, root_path):
    def read(p):
        try:
            with open(p, encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            return {}
    if len(live_keys(RELEASE, read(root_path))) < len(RELEASE):
        return RELEASE[1:]
    trust = read(state_path)
    trust = trust.get("trust") if isinstance(trust, dict) else None
    note = trust.get("retired") if isinstance(trust, dict) else None
    if len(live_keys(RELEASE, note)) == len(RELEASE):
        return RELEASE
    os.makedirs(os.path.dirname(root_path), exist_ok=True)
    with open(root_path, "w", encoding="utf-8") as f:
        json.dump({"m": note["m"], "sig": note["sig"]}, f)
    return RELEASE[1:]


if __name__ == "__main__" and sys.argv[1:2] == ["required"]:
    print("yes" if required(sys.argv[2]) else "no")
elif __name__ == "__main__":
    try:
        keys = keys_now(sys.argv[4], sys.argv[5]) if len(sys.argv) > 5 else RELEASE
        why = check(sys.argv[1], sys.argv[2], sys.argv[3], json.load(sys.stdin), keys)
    except Exception as e:
        why = "could not check (%s)" % type(e).__name__
    print(why)
    sys.exit(0 if why == "ok" else 1)
