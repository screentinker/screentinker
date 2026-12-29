"""Generate (or check) the WebView2 COM vtable table the native Windows player uses (#1281).

The player talks to Microsoft Edge WebView2 through comtypes, with interface definitions of its own:
screentinker_native/platform/windows/webview2_abi.py. A COM call goes through a vtable SLOT, so one
method out of order calls the wrong function (a crash, not an error). That file is therefore never
written by hand: this script reads the C vtable structs (`typedef struct <I>Vtbl { ... }`) of the
SDK's MIDL-generated WebView2.h, which list every slot in order with the interface that declares it,
and writes each needed interface's IID, base and own methods, with each parameter's direction, type
and name.

    python webview2_abi_gen.py <path to WebView2.h> --version 1.0.4402.50   # write the table
    python webview2_abi_gen.py <path to WebView2.h> --check                 # fail if it differs

build.ps1 runs --check against the header of the SDK package it downloads, so a table that does
not match the header it claims to come from never reaches an installer. Standard library only.
"""

import argparse
import hashlib
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "..", "screentinker_native", "platform", "windows", "webview2_abi.py")

# Every interface the player calls or implements, base interfaces included (ICoreWebView2_8 needs
# _2 to _7 for its vtable offsets).
NEEDED = [
    "ICoreWebView2Environment",
    "ICoreWebView2Controller",
    "ICoreWebView2",
    "ICoreWebView2_2", "ICoreWebView2_3", "ICoreWebView2_4", "ICoreWebView2_5",
    "ICoreWebView2_6", "ICoreWebView2_7", "ICoreWebView2_8",
    "ICoreWebView2Settings",
    "ICoreWebView2NavigationCompletedEventArgs",
    "ICoreWebView2WebMessageReceivedEventArgs",
    "ICoreWebView2ProcessFailedEventArgs",
    "ICoreWebView2WebResourceRequestedEventArgs",
    "ICoreWebView2WebResourceRequest",
    "ICoreWebView2WebResourceResponse",
    # Implemented by the player (completion handlers and event handlers).
    "ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler",
    "ICoreWebView2CreateCoreWebView2ControllerCompletedHandler",
    "ICoreWebView2NavigationCompletedEventHandler",
    "ICoreWebView2WebMessageReceivedEventHandler",
    "ICoreWebView2ProcessFailedEventHandler",
    "ICoreWebView2WebResourceRequestedEventHandler",
    "ICoreWebView2ExecuteScriptCompletedHandler",
    "ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler",
]

ENTRY = re.compile(r"DECLSPEC_XFGVIRT\(\s*(\w+)\s*,\s*(\w+)\s*\)\s*(?:/\*[^*]*\*/\s*)?(\w+)\s*\(\s*STDMETHODCALLTYPE\s*\*\s*(\w+)\s*\)\s*\((.*?)\);",
                   re.S)
IID = re.compile(r'MIDL_INTERFACE\("([0-9a-fA-F-]{36})"\)\s*(\w+)\s*:\s*public\s+(\w+)')
COMMENT = re.compile(r"/\*(.*?)\*/", re.S)


def _param(text):
    dirs = " ".join(COMMENT.findall(text))
    flags = [f for f in ("in", "out", "retval") if "[%s]" % f in dirs]
    body = COMMENT.sub(" ", text)
    toks = [t for t in body.replace("*", " * ").split() if not re.fullmatch(r"_\w+_(\(\w+\))?", t)]
    name = toks[-1]
    typ = " ".join(toks[:-1]).replace(" *", "*").replace("* *", "**")
    typ = re.sub(r"\s+\*", "*", typ)
    return (" ".join(flags) or "in", typ, name)


def parse(header_text):
    iids = {m.group(2): (m.group(1).lower(), m.group(3)) for m in IID.finditer(header_text)}
    out = {}
    for name in NEEDED:
        m = re.search(r"typedef struct %sVtbl\s*\{(.*?)\}\s*%sVtbl;" % (name, name), header_text, re.S)
        if not m:
            raise SystemExit("no vtable for %s in the header" % name)
        if name not in iids:
            raise SystemExit("no IID for %s in the header" % name)
        entries = []
        for e in ENTRY.finditer(m.group(1)):
            decl, method, ret, method2, params = e.groups()
            if method != method2:
                raise SystemExit("%s: XFG name %s != slot %s" % (name, method, method2))
            parts = [p for p in params.split(",")]
            parts = parts[1:]                       # `This`
            entries.append((decl, method, ret, tuple(_param(p) for p in parts if p.strip())))
        iid, base = iids[name]
        own = [(meth, ret, params) for decl, meth, ret, params in entries if decl == name]
        out[name] = {"iid": iid, "base": base, "slots": len(entries), "methods": own}
    # The slots of an interface are its base's slots followed by its own, exactly.
    for name, d in out.items():
        base_slots = 3 if d["base"] == "IUnknown" else out[d["base"]]["slots"]
        if base_slots + len(d["methods"]) != d["slots"]:
            raise SystemExit("%s: %d base + %d own != %d slots" % (name, base_slots, len(d["methods"]), d["slots"]))
    return out


def render(table, version, sha):
    lines = [
        '"""WebView2 COM interfaces as the SDK header defines them: GENERATED, do not edit (#1281).',
        "",
        "Written by native/packaging/windows/webview2_abi_gen.py from the C vtable structs of WebView2.h in",
        "the Microsoft.Web.WebView2 NuGet package %s (header sha256 %s)." % (version, sha),
        "Each interface: its IID, its base, the number of vtable slots (IUnknown's three included) and its",
        "OWN methods in slot order, each with its return type and parameters (direction, C type, name).",
        "platform/windows/webview2.py turns this into comtypes interfaces. Data only: importable anywhere.",
        '"""',
        "",
        "SDK_VERSION = %r" % version,
        "HEADER_SHA256 = %r" % sha,
        "",
        "INTERFACES = {",
    ]
    for name in NEEDED:
        d = table[name]
        lines.append("    %r: {" % name)
        lines.append("        \"iid\": %r, \"base\": %r, \"slots\": %d," % (d["iid"], d["base"], d["slots"]))
        lines.append("        \"methods\": [")
        for meth, ret, params in d["methods"]:
            lines.append("            (%r, %r, %r)," % (meth, ret, params))
        lines.append("        ],")
        lines.append("    },")
    lines.append("}")
    return "\n".join(lines) + "\n"


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("header")
    ap.add_argument("--version", help="the SDK package version the header came from (when writing)")
    ap.add_argument("--check", action="store_true", help="fail unless the committed table matches this header")
    a = ap.parse_args(argv)
    raw = open(a.header, "rb").read()
    sha = hashlib.sha256(raw).hexdigest()
    table = parse(raw.decode("utf-8", "replace"))
    if a.check:
        sys.path.insert(0, os.path.dirname(OUT))
        import importlib.util
        spec = importlib.util.spec_from_file_location("webview2_abi", OUT)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        committed = {k: {"iid": v["iid"], "base": v["base"], "slots": v["slots"],
                         "methods": [tuple(m) for m in v["methods"]]} for k, v in mod.INTERFACES.items()}
        fresh = {k: {"iid": v["iid"], "base": v["base"], "slots": v["slots"],
                     "methods": [tuple(m) for m in v["methods"]]} for k, v in table.items()}
        if committed != fresh:
            for k in NEEDED:
                if committed.get(k) != fresh.get(k):
                    print("MISMATCH: %s" % k)
            raise SystemExit("webview2_abi.py does not match %s (sdk %s); regenerate it" % (a.header, mod.SDK_VERSION))
        print("webview2_abi.py matches %s (%d interfaces)" % (a.header, len(fresh)))
        return
    if not a.version:
        raise SystemExit("--version is required when writing")
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        f.write(render(table, a.version, sha))
    print("wrote %s" % os.path.normpath(OUT))


if __name__ == "__main__":
    main()
