#!/bin/bash
# Do the player packages CI built hold what this source holds? Run before they are signed: the release key vouches for these files,
# so a build service somebody broke into must not be able to slip something in.
#
#   same-packages.sh <git ref> <folder>     folder: ScreenTinker.ipk, com.lg.app.signage.ipk, autorun.zip as downloaded from the release
#
# Builds them again from a clean copy of <git ref> and compares every file inside. The archives themselves differ (dates, packer).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; REF="${1:?git ref}"; GOT="$(cd "${2:?folder}" && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
mkdir "$T/src" "$T/own"; git -C "$ROOT" archive "$REF" | tar x -C "$T/src"
[ -d "$ROOT/server/node_modules" ] || { echo "ERROR: run 'npm ci' in server/ first (the BrightSign player is packed from it)." >&2; exit 1; }
ln -s "$(readlink -f "$ROOT/server/node_modules")" "$T/src/server/node_modules"
( cd "$T/src/webos" && ./build-ipk.sh "$T/own/ScreenTinker.ipk" && ./build-ipk.sh --app-id com.lg.app.signage "$T/own/com.lg.app.signage.ipk" ) >"$T/log" 2>&1 || { cat "$T/log" >&2; exit 1; }
( cd "$T/src" && scripts/build-autorun-zip.sh -o "$T/own/autorun.zip" ) >"$T/log" 2>&1 || { cat "$T/log" >&2; exit 1; }
python3 -I - "$T/own" "$GOT" <<'PY'
import io, os, sys, tarfile, zipfile

def ipk(path):
    b, at, out = open(path, "rb").read(), 8, {}
    while at + 60 <= len(b):
        name, size = b[at:at + 16].decode().strip().rstrip("/"), int(b[at + 48:at + 58])
        if name.endswith(".tar.gz"):
            for m in tarfile.open(fileobj=io.BytesIO(b[at + 60:at + 60 + size])).getmembers():
                f = m.name[2:] if m.name.startswith("./") else m.name
                if m.isdir():
                    continue
                if not m.isfile():
                    sys.exit("%s: %s is not a plain file" % (path, f))
                # Written by the packer, with its own name, dates and sizes in it: nothing in them runs. Any other extra file counts.
                if name.startswith("control") and f == "control" or f.startswith("usr/palm/packages/") and f.endswith("/packageinfo.json"):
                    continue
                out[name.split(".")[0] + "/" + f] = tarfile.open(fileobj=io.BytesIO(b[at + 60:at + 60 + size])).extractfile(m.name).read()
        at += 60 + size + size % 2
    return out

def zipped(path):
    z = zipfile.ZipFile(path)
    if len(set(z.namelist())) != len(z.namelist()):
        sys.exit("%s holds a file twice" % path)
    return {n: z.read(n) for n in z.namelist() if not n.endswith("/")}

bad = 0
for name in ("ScreenTinker.ipk", "com.lg.app.signage.ipk", "autorun.zip"):
    own, got = ((ipk if name.endswith(".ipk") else zipped)(os.path.join(d, name)) for d in sys.argv[1:3])
    diff = sorted(set(own) ^ set(got) | {f for f in set(own) & set(got) if own[f] != got[f]})
    print("    %s: %s" % (name, "the same %d files as this source" % len(own) if not diff else "DIFFERS in " + ", ".join(diff[:8])))
    bad += bool(diff)
sys.exit(1 if bad else 0)
PY
