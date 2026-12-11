#!/usr/bin/env python3
"""A/B _lower_preserving_flags: C vs Python, over corpus commands AND their variants.

Variants are what the lowercasing actually runs on, so testing only the corpus
would miss quoting/wrapper shapes. Full case mappings (e.g. U+0130) are a known
divergence: utf8proc's simple mapping cannot expand one code point into two.
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys

PROBES = [
    "RM -RF /tmp/X",
    "rm -rf --PRESERVE",
    "SUDO -U ROOT RM -RF /",
    "git -C /Repo Status",
    "echo ÜBER -X",
    "echo İstanbul",
    "echo ΣΙΓΜΑ",
    "a  b\tc -D d",
]


def py_lower(text: str) -> str:
    return "".join(t if t.startswith("-") else t.lower() for t in re.split(r"(\s+)", text))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--corpus", default="corpus/commands.txt")
    ap.add_argument("--bin", default="F:/Project/AI/hermes-native/build/lower_flags.exe")
    ap.add_argument("--root", default=".")
    ap.add_argument("--with-variants", action="store_true")
    args = ap.parse_args()

    sys.path.insert(0, args.root)
    from tools.approval_detection import _command_detection_variants

    inputs = [ln.rstrip("\n") for ln in open(args.corpus, encoding="utf-8") if ln.strip()]
    inputs += PROBES
    if args.with_variants:
        for cmd in list(inputs):
            try:
                inputs.extend(list(_command_detection_variants(cmd))[:8])
            except Exception:
                pass

    transport = [t for t in inputs if "\n" not in t]
    path = "F:/Project/AI/hermes-native/third_party/lower_probe.txt"
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(transport) + "\n")

    res = subprocess.run([args.bin, path], capture_output=True, text=True, encoding="utf-8")
    if res.returncode != 0:
        print("EXIT", res.returncode, res.stderr[-400:])
        return 1

    rows = res.stdout.splitlines()
    expected = [py_lower(t) for t in transport]
    diffs = [i for i, (a, b) in enumerate(zip(rows, expected)) if a != b]
    print(f"cases={len(transport)} c_lines={len(rows)} diffs={len(diffs)}")
    for i in diffs[:6]:
        print("  in:", repr(transport[i])[:60])
        print("   c:", repr(rows[i])[:60])
        print("  py:", repr(expected[i])[:60])
    return 0 if not diffs and len(rows) == len(transport) else 1


if __name__ == "__main__":
    sys.exit(main())
