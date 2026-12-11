#!/usr/bin/env python3
"""A/B _mask_quoted_newlines: C vs Python. Records travel NUL-separated, since the
transform is all about newlines."""

from __future__ import annotations

import argparse
import subprocess
import sys

PROBES = [
    "echo \"line1\nline2\"",
    "echo 'a\nb'",
    "echo \"$(printf 'x\ny')\"",
    "echo $(printf 'x\ny')",
    "cat <<'EOF'\nsudo reboot\nEOF",
    "echo \"unclosed\nstill quoted",
    "echo plain\nsudo reboot",
    "echo \"a\rb\"",
    "echo `printf 'p\nq'`",
    "#comment\nrm -rf /tmp/x",
    "echo \"multi\nline\narg\" | grep x",
]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--corpus", default="corpus/commands.txt")
    ap.add_argument("--bin", default="F:/Project/AI/hermes-native/build/mask_qnl.exe")
    ap.add_argument("--root", default=".")
    args = ap.parse_args()

    sys.path.insert(0, args.root)
    from tools.approval_quoted_newlines import _mask_quoted_newlines

    inputs = [ln.rstrip("\n") for ln in open(args.corpus, encoding="utf-8") if ln.strip()]
    inputs += PROBES

    path = "F:/Project/AI/hermes-native/third_party/qnl_probe.bin"
    with open(path, "wb") as f:
        for item in inputs:
            f.write(item.encode("utf-8") + b"\x00")

    res = subprocess.run([args.bin, path], capture_output=True)
    if res.returncode != 0:
        print("EXIT", res.returncode)
        return 1

    got = res.stdout.decode("utf-8", "surrogatepass").split("\x00")
    if got and got[-1] == "":
        got.pop()
    expected = [_mask_quoted_newlines(item) for item in inputs]

    diffs = [i for i, (a, b) in enumerate(zip(got, expected)) if a != b]
    print(f"cases={len(inputs)} c_records={len(got)} diffs={len(diffs)}")
    for i in diffs[:6]:
        print("  in:", repr(inputs[i])[:70])
        print("   c:", repr(got[i])[:70])
        print("  py:", repr(expected[i])[:70])
    return 0 if not diffs and len(got) == len(expected) else 1


if __name__ == "__main__":
    sys.exit(main())
