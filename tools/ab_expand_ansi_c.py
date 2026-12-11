#!/usr/bin/env python3
"""A/B the C $'...' expansion against approval_ansi_c.expand_ansi_c_quotes."""

from __future__ import annotations

import argparse
import subprocess
import sys

PROBES = [
    "echo $'\\x72\\x6d' -rf /",
    "rm $'\\x2drf' /",
    "$'\\x72\\x6d' -rf /",
    "echo $'a\\'b'",
    "printf $'\\101\\102'",
    "echo \"$'x'\"",
    "echo '$\\'x'",
    "echo $'\\u00e9'",
    "echo $'\\cA'",
    "echo $'\\0nul'",
    "echo $" + "'unterminated",
    "echo $$'x'",
    "echo $'\\\\'",
    "x=$\"loc\"",
    "echo $'\\e[31mred'",
]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--corpus", default="corpus/commands.txt")
    ap.add_argument("--bin", default="F:/Project/AI/hermes-native/build/expand_ansi_c.exe")
    ap.add_argument("--root", default=".")
    args = ap.parse_args()

    sys.path.insert(0, args.root)
    from tools.approval_ansi_c import expand_ansi_c_quotes

    commands = [ln.rstrip("\n") for ln in open(args.corpus, encoding="utf-8") if ln.strip()]
    commands += PROBES
    transport = [c for c in commands if "\n" not in c]

    probe_path = "F:/Project/AI/hermes-native/third_party/ansi_probe.txt"
    with open(probe_path, "w", encoding="utf-8") as f:
        f.write("\n".join(transport) + "\n")

    res = subprocess.run([args.bin, probe_path], capture_output=True, text=True, encoding="utf-8")
    if res.returncode != 0:
        print("EXIT", res.returncode, res.stderr[-400:])
        return 1

    rows = res.stdout.splitlines()
    expected = [expand_ansi_c_quotes(c) for c in transport]
    # Multi-line results would shift line-based transport; report them separately.
    diffs = [i for i, (got, want) in enumerate(zip(rows, expected)) if got != want]
    print(f"cases={len(transport)} c_lines={len(rows)} diffs={len(diffs)}")
    for i in diffs[:6]:
        print("  in:", repr(transport[i])[:64])
        print("   c:", repr(rows[i])[:70])
        print("  py:", repr(expected[i])[:70])
    return 0 if not diffs and len(rows) == len(transport) else 1


if __name__ == "__main__":
    sys.exit(main())
