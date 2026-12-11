#!/usr/bin/env python3
"""Freeze _command_detection_variants output (the P4.2 gate).

Variant generation is order-sensitive and deduplicated, and it is what makes the
rule pass see wrapper/quoting/heredoc shapes. Before porting it to C the reference
sequence has to be frozen, otherwise "looks equivalent" is unfalsifiable.

usage:
  python tools/freeze_variants_golden.py --write
  python tools/freeze_variants_golden.py
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys

GOLDEN = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                      "tests", "tools", "fixtures", "variants_golden.json")

VARIANTS = [
    ("default", {}),
    ("floors", {"floors": True}),
    ("eval_depth1", {"eval_depth": 1}),
]


def digest(command: str, kwargs: dict) -> str:
    from tools.approval_detection import _command_detection_variants

    h = hashlib.sha256()
    n = 0
    try:
        for variant in _command_detection_variants(command, **kwargs):
            h.update(variant.encode("utf-8", "surrogatepass"))
            h.update(b"\x1e")  # record separator
            n += 1
    except Exception as exc:
        return f"raised:{type(exc).__name__}"
    h.update(f"#n={n}".encode("utf-8"))
    return h.hexdigest()


def build(commands: list[str]) -> dict:
    out = {}
    for name, kwargs in VARIANTS:
        out[name] = [digest(c, kwargs) for c in commands]
    return {"commands": len(commands), "combos": out}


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
        print(f"wrote {GOLDEN}: {fresh['commands']} commands x {len(fresh['combos'])} combos")
        return 0

    with open(GOLDEN, encoding="utf-8") as f:
        golden = json.load(f)

    diffs = []
    for combo, rows in fresh["combos"].items():
        old = golden.get("combos", {}).get(combo, [])
        for idx, (a, b) in enumerate(zip(rows, old)):
            if a != b:
                diffs.append(f"{combo}[{idx}] {commands[idx][:50]!r}")
    print(f"commands={fresh['commands']} combos={len(fresh['combos'])} diffs={len(diffs)}")
    for d in diffs[:8]:
        print("  -", d)
    return 0 if not diffs else 1


if __name__ == "__main__":
    sys.exit(main())
