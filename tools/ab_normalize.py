#!/usr/bin/env python3
"""P4.1 final gate: diff the C normalization pipeline against the frozen digests."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import sys


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--golden", default="tests/tools/fixtures/normalize_golden.json")
    ap.add_argument("--corpus", default="corpus/commands.txt")
    ap.add_argument("--bin", default="F:/Project/AI/hermes-native/build/hx_normalize.exe")
    ap.add_argument("--root", default=".")
    args = ap.parse_args()

    sys.path.insert(0, args.root)
    from tools.ansi_strip import _ANSI_ESCAPE_RE
    from tools.approval_home_fold import _home_spellings

    IFS_RE = r"\$\{IFS\b[^}]*\}|\$IFS\b"

    commands = [ln.rstrip("\n") for ln in open(args.corpus, encoding="utf-8") if ln.strip()]
    golden = json.load(open(args.golden, encoding="utf-8"))

    # Spellings exactly as approval_home_fold derives them for each command.
    import hermes_constants

    hh = hermes_constants.get_hermes_home().expanduser()
    user_home = os.path.expanduser("~")
    user_paths = [user_home, os.path.realpath(user_home), os.environ.get("HOME", "")]

    transport = [(i, c) for i, c in enumerate(commands) if "\n" not in c]
    rows = []
    for idx, cmd in transport:
        hs = _home_spellings([str(hh), os.path.realpath(str(hh))], cmd)
        us = _home_spellings(user_paths, cmd)
        rows.append("|".join(hs) + "\t" + "|".join(us) + "\t" + cmd)

    path = "F:/Project/AI/hermes-native/third_party/normalize_probe.txt"
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(rows) + "\n")

    res = subprocess.run([args.bin, _ANSI_ESCAPE_RE.pattern, IFS_RE, path],
                         capture_output=True, text=True, encoding="utf-8")
    if res.returncode != 0:
        print("EXIT", res.returncode, res.stderr[-400:])
        return 1

    got = res.stdout.splitlines()
    diffs = []
    for (pos, (idx, cmd)) in enumerate(transport):
        if pos >= len(got):
            diffs.append(idx)
            continue
        digest = hashlib.sha256(got[pos].encode("utf-8", "surrogatepass")).hexdigest()
        if digest != golden["rows"][idx]:
            diffs.append(idx)

    print(f"cases={len(transport)} c_lines={len(got)} diffs={len(diffs)}")
    for idx in diffs[:6]:
        print("  -", repr(commands[idx])[:70])
    return 0 if not diffs else 1


if __name__ == "__main__":
    sys.exit(main())
