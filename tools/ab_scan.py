#!/usr/bin/env python3
"""A/B harness for `hx scan`: recomputes the reference numbers in Python and
diffs them against the native JSON.

Rules must match src/scan.h exactly (skip set, extension map, hidden dirs) and
the line-counting boundary must match src/scan.cpp (a final line without a
trailing newline still counts).

usage:
  hx scan --root <dir> --json > native.json
  python tools/ab_scan.py --root <dir> --native native.json
"""

from __future__ import annotations

import argparse
import json
import os
import sys

SKIP_DIRS = {
    "node_modules", ".git", "dist", "build", "__pycache__", ".venv", "venv", "Library",
    "Temp", "release", "release-ai4tools", "release-ai4tools-0110",
    "release-ai4tools-0113", "release-ai4tools-0114", "release-ai4tools-019",
    "obj", "bin",
}

EXT_LANG = {
    ".py": "py", ".ts": "ts", ".tsx": "tsx", ".js": "js", ".cjs": "js", ".mjs": "js",
    ".cpp": "cpp", ".cc": "cpp", ".c": "c", ".h": "h", ".hpp": "h", ".rs": "rs",
    ".cs": "cs", ".go": "go", ".sh": "sh", ".ps1": "ps1",
}


def count_lines(path: str) -> int:
    with open(path, "rb") as f:
        data = f.read()
    if not data:
        return 0
    n = data.count(b"\n")
    if not data.endswith(b"\n"):
        n += 1
    return n


def scan(root: str) -> dict:
    by_lang: dict[str, dict[str, int]] = {}
    files = 0
    loc = 0
    skipped = 0
    errors = 0

    stack = [root]
    while stack:
        d = stack.pop()
        try:
            entries = list(os.scandir(d))
        except OSError:
            errors += 1
            continue
        for e in entries:
            try:
                if e.is_dir(follow_symlinks=False):
                    if e.name in SKIP_DIRS or (e.name.startswith(".") and e.name):
                        skipped += 1
                        continue
                    stack.append(e.path)
                    continue
                if not e.is_file(follow_symlinks=False):
                    continue
            except OSError:
                errors += 1
                continue

            lang = EXT_LANG.get(os.path.splitext(e.name)[1].lower())
            if lang is None:
                continue
            try:
                n = count_lines(e.path)
            except OSError:
                errors += 1
                continue
            lane = by_lang.setdefault(lang, {"files": 0, "loc": 0})
            lane["files"] += 1
            lane["loc"] += n
            files += 1
            loc += n

    return {
        "total_files": files,
        "total_loc": loc,
        "skipped_dirs": skipped,
        "errors": errors,
        "by_lang": dict(sorted(by_lang.items(), key=lambda kv: (-kv[1]["loc"], kv[0]))),
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", required=True)
    ap.add_argument("--native", required=True, help="JSON file produced by `hx scan --json`")
    args = ap.parse_args()

    with open(args.native, "r", encoding="utf-8") as f:
        native = json.load(f)

    ref = scan(args.root)

    diffs = []
    for key in ("total_files", "total_loc"):
        if ref[key] != native.get(key):
            diffs.append(f"{key}: python={ref[key]} native={native.get(key)}")

    ref_langs = set(ref["by_lang"])
    nat_langs = set(native.get("by_lang", {}))
    for lang in sorted(ref_langs - nat_langs):
        diffs.append(f"lang {lang}: only in python ({ref['by_lang'][lang]})")
    for lang in sorted(nat_langs - ref_langs):
        diffs.append(f"lang {lang}: only in native ({native['by_lang'][lang]})")
    for lang in sorted(ref_langs & nat_langs):
        r, n = ref["by_lang"][lang], native["by_lang"][lang]
        if r["files"] != n["files"] or r["loc"] != n["loc"]:
            diffs.append(f"lang {lang}: python={r} native={n}")

    print(f"python: files={ref['total_files']} loc={ref['total_loc']} langs={len(ref['by_lang'])}")
    print(f"native: files={native.get('total_files')} loc={native.get('total_loc')} "
          f"langs={len(nat_langs)}")
    print(f"diffs={len(diffs)}")
    for d in diffs[:20]:
        print("  -", d)

    return 0 if not diffs else 1


if __name__ == "__main__":
    sys.exit(main())
