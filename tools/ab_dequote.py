#!/usr/bin/env python3
"""Exhaustive A/B of _dequoted_escape over code points x quote contexts."""

from __future__ import annotations

import argparse
import subprocess
import sys

QUOTES = {"none": None, "single": "'", "double": '"'}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--bin", default="F:/Project/AI/hermes-native/build/dequote_check.exe")
    ap.add_argument("--max-cp", default="0x2FF")
    ap.add_argument("--root", default=".")
    args = ap.parse_args()

    sys.path.insert(0, args.root)
    from tools.approval_detection import _dequoted_escape

    max_cp = int(args.max_cp, 0)
    res = subprocess.run([args.bin, str(max_cp)], capture_output=True, text=True, encoding="utf-8")
    if res.returncode != 0:
        print("EXIT", res.returncode, res.stderr[-300:])
        return 1

    rows = [ln.split() for ln in res.stdout.splitlines() if ln.strip()]
    checked = 0
    diffs = []
    for parts in rows:
        cp = int(parts[0])
        name = parts[1]
        got = "".join(chr(int(h, 16)) for h in parts[2:])
        want = _dequoted_escape(chr(cp), QUOTES[name])
        checked += 1
        if got != want:
            diffs.append((cp, name, got, want))

    print(f"cases={checked} diffs={len(diffs)}")
    for cp, name, got, want in diffs[:6]:
        print(f"  U+{cp:04X} quote={name}: c={got!r} py={want!r}")
    return 0 if not diffs else 1


if __name__ == "__main__":
    sys.exit(main())
