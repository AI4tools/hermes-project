#!/usr/bin/env python3
"""Freeze / verify ``_iter_shell_command_word_spans`` output (the high-level P2 gate).

Chosen port target: one C call must return, for a whole command, exactly the
sequence of (word_start, word_end, word) that Python yields today — including
wrapper/option/positional handling, deobfuscation, env assignments and
redirections. That is a much coarser unit than `_scan_shell`, so a native call
replaces ~25 Python scans instead of one.

usage:
  python tools/freeze_word_spans_golden.py --write
  python tools/freeze_word_spans_golden.py --check
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys

GOLDEN = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                      "tests", "tools", "fixtures", "word_spans_golden.json")


def digest(command: str) -> str:
    from tools.approval_detection import _iter_shell_command_word_spans

    h = hashlib.sha256()
    n = 0
    for start, end, word in _iter_shell_command_word_spans(command):
        h.update(f"{start}|{end}|{word};".encode("utf-8"))
        n += 1
    h.update(f"#n={n}".encode("utf-8"))
    return h.hexdigest()


def build(commands: list[str]) -> dict:
    rows = []
    for cmd in commands:
        try:
            rows.append(digest(cmd))
        except Exception as exc:
            rows.append(f"raised:{type(exc).__name__}")
    return {"commands": len(commands), "rows": rows}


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
        print(f"wrote {GOLDEN}: {fresh['commands']} commands")
        return 0

    with open(GOLDEN, encoding="utf-8") as f:
        golden = json.load(f)

    diffs = []
    if golden.get("commands") != fresh["commands"]:
        diffs.append(f"command count {golden.get('commands')} -> {fresh['commands']}")
    for idx, (got, want) in enumerate(zip(fresh["rows"], golden.get("rows", []))):
        if got != want:
            diffs.append(f"[{idx}] {commands[idx][:60]!r}: {want[:12]} -> {got[:12]}")

    print(f"commands={fresh['commands']} diffs={len(diffs)}")
    for d in diffs[:10]:
        print("  -", d)
    return 0 if not diffs else 1


if __name__ == "__main__":
    sys.exit(main())
