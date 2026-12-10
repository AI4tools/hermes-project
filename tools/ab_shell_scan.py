#!/usr/bin/env python3
"""A/B the native `_scan_shell` twin (`hxs shellscan`) against the frozen golden.

The golden file holds one sha256 per (combo, command) over the Python step
stream. This runs the C scanner with the same flags, rebuilds the identical
digest from its output, and reports every mismatch — the P2 acceptance gate is
`diffs == 0`.

usage:
  python tools/ab_shell_scan.py --corpus corpus/commands.txt \
      --golden tests/tools/fixtures/shell_scan_golden.json --hxs build/hxs.exe
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import sys

COMBOS = [
    ("default", {}, []),
    ("subst_q_naive_backtick", {"subst": "q", "naive_backtick": True}, ["--subst", "q", "--naive"]),
    ("comments", {"comments": True}, ["--comments"]),
    ("subst_u_brace", {"subst": "u", "brace": True}, ["--subst", "u", "--brace"]),
    ("subst_q_comments", {"subst": "q", "comments": True}, ["--subst", "q", "--comments"]),
    ("subst_uq_brace", {"subst": "uq", "brace": True}, ["--subst", "uq", "--brace"]),
    ("subst_uq_brace_comments", {"subst": "uq", "brace": True, "comments": True},
     ["--subst", "uq", "--brace", "--comments"]),
    ("subst_uq_stop_comments", {"subst": "uq", "stop_unterminated": True, "comments": True},
     ["--subst", "uq", "--stop", "--comments"]),
]


KINDS = {0: "char", 1: "esc", 2: "quote", 3: "subst", 4: "comment"}


def digest_from_native(line: str) -> str:
    h = hashlib.sha256()
    n = 0
    line = line.strip()
    if line:
        for token in line.split(" "):
            kind, i, j, q = token.split(":")
            quote = "None" if int(q) == 0 else repr(chr(int(q)))
            h.update(f"{KINDS[int(kind)]}|{int(i)}|{int(j)}|{quote};".encode("utf-8"))
            n += 1
    h.update(f"#n={n}".encode("utf-8"))
    return h.hexdigest()


def run(hxs: str, corpus: str, args: list[str], start: int | None = None) -> list[str]:
    cmd = [hxs, "shellscan", "--corpus", corpus, *args]
    if start is not None:
        cmd += ["--start", str(start)]
    out = subprocess.run(cmd, capture_output=True, text=True, check=True).stdout
    return [ln for ln in out.splitlines()]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--corpus", default="corpus/commands.txt")
    ap.add_argument("--golden", default="tests/tools/fixtures/shell_scan_golden.json")
    ap.add_argument("--hxs", default="F:/Project/AI/hermes-native/build/hxs.exe")
    args = ap.parse_args()

    with open(args.golden, encoding="utf-8") as f:
        golden = json.load(f)

    commands = [ln.rstrip("\n") for ln in open(args.corpus, encoding="utf-8") if ln.strip()]
    total_diffs = 0

    for name, _kwargs, cli in COMBOS:
        rows = run(args.hxs, args.corpus, cli)
        expected = golden["combos"][name]
        diffs = [idx for idx, (got, want) in enumerate(zip(rows, expected))
                 if digest_from_native(got) != want]
        if len(rows) != len(expected):
            diffs.append(f"line count {len(rows)} != {len(expected)}")
        total_diffs += len(diffs)
        print(f"{name:28s} n={len(rows):4d} diffs={len(diffs)}")
        for idx in diffs[:3]:
            print(f"    [{idx}] {commands[idx][:70]!r}")

    # offset variant: hxs --start-half starts every line at len//2
    rows = run(args.hxs, args.corpus, ["--subst", "uq", "--brace", "--start-half"])
    expected = golden["combos"]["offset_half"]
    diffs = [idx for idx, (got, want) in enumerate(zip(rows, expected))
             if digest_from_native(got) != want]
    total_diffs += len(diffs)
    print(f"{'offset_half':28s} n={len(rows):4d} diffs={len(diffs)}")

    print(f"TOTAL diffs={total_diffs}")
    return 0 if total_diffs == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
