#!/usr/bin/env python3
"""P4.0 gate: diff PCRE2 verdicts (hxrules) against Python `re` rule by rule.

For every corpus command each rule is evaluated both ways; the report names the
rules that disagree rather than just a total, because a single divergent rule
decides whether the whole-detector rewrite is viable.

usage:
  python tools/ab_rules.py --corpus corpus/commands.txt --hxrules F:/.../build/hxrules.exe
"""

from __future__ import annotations

import argparse
import collections
import os
import subprocess
import sys


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--corpus", default="corpus/commands.txt")
    ap.add_argument("--hxrules", default="F:/Project/AI/hermes-native/build/hxrules.exe")
    ap.add_argument("--root", default=".")
    args = ap.parse_args()

    sys.path.insert(0, args.root)
    import tools.approval_detection as d

    rules = [p for p, _ in list(d.HARDLINE_PATTERNS) + list(d.DANGEROUS_PATTERNS)]
    compiled = [
        (pattern, description, __import__("re").compile(pattern, d._RE_FLAGS))
        for pattern, description in list(d.HARDLINE_PATTERNS) + list(d.DANGEROUS_PATTERNS)
    ]
    commands = [ln.rstrip("\n") for ln in open(args.corpus, encoding="utf-8") if ln.strip()]

    out = subprocess.run([args.hxrules, "--corpus", args.corpus],
                         capture_output=True, text=True, check=True).stdout
    native_rows = {}
    for line in out.splitlines():
        if ":" not in line:
            continue
        idx, _, ids = line.partition(":")
        if ids == "invalid-utf8":
            native_rows[int(idx)] = None
            continue
        native_rows[int(idx)] = {int(x) for x in ids.split(",") if x}

    if len(native_rows) != len(commands):
        print(f"line count mismatch: native {len(native_rows)} vs corpus {len(commands)}")

    per_rule = collections.Counter()
    examples = collections.defaultdict(list)
    checked = 0
    for idx, command in enumerate(commands):
        want_native = native_rows.get(idx)
        if want_native is None:
            continue
        checked += 1
        for k, (pattern, description, rx) in enumerate(compiled):
            py = rx.search(command) is not None
            cc = k in want_native
            if py != cc:
                per_rule[(k, description)] += 1
                if len(examples[k]) < 2:
                    examples[k].append(command[:80])

    total = sum(per_rule.values())
    print(f"commands={checked} rules={len(compiled)} disagreeing_cells={total} "
          f"rules_with_diffs={len(per_rule)}")
    for (k, description), n in per_rule.most_common(15):
        print(f"  rule {k:3d} {description[:52]:52s} diffs={n}")
        for ex in examples[k]:
            print(f"      e.g. {ex!r}")
    return 0 if total == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
