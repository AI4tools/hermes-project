#!/usr/bin/env python3
"""Freeze / verify ``_scan_shell`` step sequences (the P2 acceptance fixture).

The native port of ``_scan_shell`` must reproduce the Python step stream byte for
byte. Before writing any C, this freezes the reference stream for every flag
combination the code base actually uses, as a sha256 per (combo, command), so a
native implementation can be diffed without storing megabytes of spans.

usage:
  python tools/freeze_shell_scan_golden.py --write     # (re)generate the fixture
  python tools/freeze_shell_scan_golden.py --check     # verify current code matches
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys

COMBOS = [
    ("default", {}),
    ("subst_q_naive_backtick", {"subst": "q", "naive_backtick": True}),
    ("comments", {"comments": True}),
    ("subst_u_brace", {"subst": "u", "brace": True}),
    ("subst_q_comments", {"subst": "q", "comments": True}),
    ("subst_uq_brace", {"subst": "uq", "brace": True}),
    ("subst_uq_brace_comments", {"subst": "uq", "brace": True, "comments": True}),
    ("subst_uq_stop_comments", {"subst": "uq", "stop_unterminated": True, "comments": True}),
]

GOLDEN = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                      "tests", "tools", "fixtures", "shell_scan_golden.json")


def digest(text: str, kwargs: dict, start: int = 0, end: int | None = None) -> str:
    from tools.approval_parser_budget import _scan_shell

    h = hashlib.sha256()
    n = 0
    for kind, i, j, quote in _scan_shell(text, start, end, **kwargs):
        h.update(f"{kind}|{i}|{j}|{quote!r};".encode("utf-8"))
        n += 1
    h.update(f"#n={n}".encode("utf-8"))
    return h.hexdigest()


def load_corpus(path: str) -> list[str]:
    with open(path, encoding="utf-8") as f:
        return [line.rstrip("\n") for line in f if line.strip()]


def build(commands: list[str]) -> dict:
    out = {}
    for name, kwargs in COMBOS:
        rows = []
        for cmd in commands:
            try:
                rows.append(digest(cmd, kwargs))
            except Exception as exc:  # budget exhaustion etc. is part of the contract
                rows.append(f"raised:{type(exc).__name__}")
        out[name] = rows
    # one offset variant: scanners that start mid-string must agree too
    out["offset_half"] = [digest(c, {"subst": "uq", "brace": True}, len(c) // 2) for c in commands]
    return {"commands": len(commands), "combos": out}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--corpus", default="corpus/commands.txt")
    ap.add_argument("--write", action="store_true")
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()

    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    os.chdir(root)
    sys.path.insert(0, root)

    commands = load_corpus(args.corpus)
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
    if golden.get("commands") != fresh["commands"]:
        diffs.append(f"command count {golden.get('commands')} -> {fresh['commands']}")
    for combo, rows in fresh["combos"].items():
        old = golden.get("combos", {}).get(combo)
        if old is None:
            diffs.append(f"{combo}: missing in golden")
            continue
        if len(old) != len(rows):
            diffs.append(f"{combo}: length {len(old)} -> {len(rows)}")
        for idx, (a, b) in enumerate(zip(old, rows)):
            if a != b:
                diffs.append(f"{combo}[{idx}]: {a[:12]} -> {b[:12]}")

    print(f"commands={fresh['commands']} combos={len(fresh['combos'])} diffs={len(diffs)}")
    for d in diffs[:10]:
        print("  -", d)
    return 0 if not diffs else 1


if __name__ == "__main__":
    sys.exit(main())
