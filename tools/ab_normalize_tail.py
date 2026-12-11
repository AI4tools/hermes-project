#!/usr/bin/env python3
"""A/B the C normalization tail against the equivalent Python steps.

The five steps compared here are exactly the regex/scan tail of
_normalize_command_for_detection (ANSI strip, backslash-newline collapse, escape
strip, empty-quote strip, $IFS collapse). NFKC and the home folds are handled
elsewhere. Gate: diffs == 0 on the corpus plus targeted probes.

usage:
  python tools/ab_normalize_tail.py --hxnat F:/.../build/normalize_tail.exe
"""

from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys

IFS_RE = r"\$\{IFS\b[^}]*\}|\$IFS\b"

PROBES = [
    "\x1b[31mrm -rf /\x1b[0m",
    "rm -rf \\\n/tmp",
    "rm${IFS}-rf /",
    "rm${IFS:0:1}-rf /",
    "r" + "\\" + "m -rf /",
    "r''m -rf /",
    "echo \x1b]0;title\x07done",
    "a" + "\\" + "\r\nb",
    "x" + "\\" + " y",
    "'' rm -rf /",
]


def py_tail(text: str, ansi_sub) -> str:
    text = ansi_sub("", text)
    text = re.sub(r"\\\r?\n", "", text)
    text = re.sub(r"\\([^\n])", r"\1", text)
    text = re.sub(r"''|\"\"", "", text)
    return re.sub(IFS_RE, " ", text)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--corpus", default="corpus/commands.txt")
    ap.add_argument("--hxnat", default="F:/Project/AI/hermes-native/build/normalize_tail.exe")
    ap.add_argument("--root", default=".")
    args = ap.parse_args()

    sys.path.insert(0, args.root)
    from tools.ansi_strip import _ANSI_ESCAPE_RE

    commands = [ln.rstrip("\n") for ln in open(args.corpus, encoding="utf-8") if ln.strip()]
    commands += PROBES

    probe_path = "F:/Project/AI/hermes-native/third_party/tail_probe.txt"
    # Line-based transport cannot carry embedded newlines; those cases live in the
    # in-process golden (tests/tools/fixtures/normalize_golden.json) instead.
    transport = [c for c in commands if "\n" not in c]
    with open(probe_path, "w", encoding="utf-8") as f:
        f.write("\n".join(transport) + "\n")

    res = subprocess.run([args.hxnat, _ANSI_ESCAPE_RE.pattern, IFS_RE, probe_path],
                         capture_output=True, text=True, encoding="utf-8")
    if res.returncode != 0:
        print("EXIT", res.returncode, res.stderr[-400:])
        return 1

    rows = res.stdout.splitlines()
    expected = [py_tail(c, _ANSI_ESCAPE_RE.sub) for c in transport]
    diffs = [i for i, (got, want) in enumerate(zip(rows, expected)) if got != want]
    print(f"cases={len(transport)} c_lines={len(rows)} diffs={len(diffs)}")
    for i in diffs[:5]:
        print("  in:", repr(transport[i])[:60])
        print("   c:", repr(rows[i])[:70])
        print("  py:", repr(expected[i])[:70])
    return 0 if not diffs and len(rows) == len(transport) else 1


if __name__ == "__main__":
    sys.exit(main())
