#!/usr/bin/env python3
"""Freeze / verify _normalize_command_for_detection output (the P4.1 gate).

Normalisation is the layer that stops ANSI escapes, NUL bytes, NFKC variants,
backslash-newline splicing, home spellings and $IFS tricks from bypassing the
rules; a C port that gets one step's order wrong silently changes verdicts. So the
output is frozen here byte for byte, over the corpus plus mutation families that
target each step.

usage:
  python tools/freeze_normalize_golden.py --write
  python tools/freeze_normalize_golden.py            # verify
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys

GOLDEN = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                      "tests", "tools", "fixtures", "normalize_golden.json")

MUTATIONS = [
    "echo $'\\x72\\x6d' -rf /",          # ANSI-C quoting
    "\x1b[31mrm -rf /\x1b[0m",          # ANSI escape
    "rm -rf \\\n/tmp",                  # backslash-newline splice
    "rm${IFS}-rf${IFS}/",               # $IFS
    "rm${IFS:0:1}-rf /",                # ${IFS:0:1}
    "r\\m -rf /",                       # backslash escape
    "r''m -rf /",                       # empty-string splice
    "ｒｍ -rf /",                        # fullwidth NFKC
    "rm\0 -rf /",                       # NUL byte
    "cd ~ && rm -rf ~/.bashrc",         # user home fold
    "rm -rf C:\\Users\\alice\\.bashrc",  # windows home spelling
]


def digest(command: str) -> str:
    from tools.approval_detection import _normalize_command_for_detection

    try:
        out = _normalize_command_for_detection(command)
    except Exception as exc:
        return f"raised:{type(exc).__name__}"
    return hashlib.sha256(out.encode("utf-8", "surrogatepass")).hexdigest()


def build(commands: list[str]) -> dict:
    rows = [digest(c) for c in commands]
    mut = [digest(c) for c in MUTATIONS]
    return {"commands": len(commands), "rows": rows, "mutations": len(MUTATIONS), "mutation_rows": mut}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--corpus", default="corpus/commands.txt")
    ap.add_argument("--write", action="store_true")
    args = ap.parse_args()

    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    os.chdir(root)
    sys.path.insert(0, root)

    commands = [ln.rstrip("\n") for ln in open(args.corpus, encoding="utf-8") if ln.strip()]
    fresh = build(commands)

    if args.write:
        os.makedirs(os.path.dirname(GOLDEN), exist_ok=True)
        with open(GOLDEN, "w", encoding="utf-8") as f:
            json.dump(fresh, f, indent=0, sort_keys=True)
        print(f"wrote {GOLDEN}: {fresh['commands']} commands + {fresh['mutations']} mutations")
        return 0

    with open(GOLDEN, encoding="utf-8") as f:
        golden = json.load(f)

    diffs = []
    for name, key in (("corpus", "rows"), ("mutations", "mutation_rows")):
        for idx, (got, want) in enumerate(zip(fresh[key], golden.get(key, []))):
            if got != want:
                label = commands[idx] if name == "corpus" else MUTATIONS[idx]
                diffs.append(f"{name}[{idx}] {label[:60]!r}")

    print(f"commands={fresh['commands']} mutations={fresh['mutations']} diffs={len(diffs)}")
    for d in diffs[:10]:
        print("  -", d)
    return 0 if not diffs else 1


if __name__ == "__main__":
    sys.exit(main())
