#!/usr/bin/env python3
"""Freeze the home-folding step under a pinned environment (the last P4.1 gate).

Home folding is the one normalisation step that depends on the environment
(HOME / HERMES_HOME / LOCALAPPDATA / USERPROFILE) and on path spelling, so its
reference has to be pinned or it is not comparable across runs. This sets the
variables to fixed values, clears the realpath cache, and records the sha256 of
`_rewrite_resolved_hermes_home` then `_rewrite_resolved_user_home` for commands
that actually spell a home path.

usage:
  python tools/freeze_home_fold_golden.py --write
  python tools/freeze_home_fold_golden.py            # verify
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys

GOLDEN = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                      "tests", "tools", "fixtures", "home_fold_golden.json")

PINNED_ENV = {
    "HOME": "/home/alice",
    "USERPROFILE": "C:\\Users\\alice",
    "LOCALAPPDATA": "C:\\Users\\alice\\AppData\\Local",
    "HERMES_HOME": "/home/alice/.hermes",
}

CASES = [
    "rm -rf /home/alice/.bashrc",
    "rm -rf /home/alice/.bashrc extra",
    "cd /home/alice && rm -rf .ssh",
    "rm -rf ~/.bashrc",
    "rm -rf $HOME/.bashrc",
    "rm -rf ${HOME}/.bashrc",
    "rm -rf C:\\Users\\alice\\.bashrc",
    "rm -rf C:/Users/alice/.bashrc",
    "rm -rf /c/Users/alice/.bashrc",
    "rm -rf /C/Users/alice/.bashrc",
    "rm -rf $LOCALAPPDATA/hermes/state.db",
    "rm -rf %LOCALAPPDATA%\\hermes\\state.db",
    "rm -rf /home/alice/.hermes/state.db",
    "rm -rf ~/.hermes/state.db",
    "rm -rf /home/alice",
    "ls /home/alice/.ssh",
    "cp /home/alice/state.db /tmp/backup.db",
    "mv /home/alice/sessions /tmp/s",
    "echo /home/alice/x | tee -a /home/alice/.hermes/log",
    "rm -rf /home/alicex/.bashrc",
    "rm -rf /home/alice/.bashrc && rm -rf /home/bob/.bashrc",
    "cd /home/alice/sub/deeper && rm -rf ../x",
]


def digest(command: str) -> str:
    from tools.approval_home_fold import _rewrite_resolved_hermes_home, _rewrite_resolved_user_home

    try:
        step1 = _rewrite_resolved_hermes_home(command)
        step2 = _rewrite_resolved_user_home(step1)
    except Exception as exc:
        return f"raised:{type(exc).__name__}"
    return hashlib.sha256(step2.encode("utf-8", "surrogatepass")).hexdigest()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--write", action="store_true")
    args = ap.parse_args()

    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    os.chdir(root)
    sys.path.insert(0, root)

    for key, value in PINNED_ENV.items():
        os.environ[key] = value
    try:
        from tools.approval_realpath_cache import clear_cache

        clear_cache()
    except Exception:
        pass

    rows = [digest(c) for c in CASES]
    payload = {"cases": len(CASES), "pinned_env": PINNED_ENV, "rows": rows}

    if args.write:
        os.makedirs(os.path.dirname(GOLDEN), exist_ok=True)
        with open(GOLDEN, "w", encoding="utf-8") as f:
            json.dump(payload, f, indent=0, sort_keys=True)
        print(f"wrote {GOLDEN}: {len(CASES)} cases")
        return 0

    with open(GOLDEN, encoding="utf-8") as f:
        golden = json.load(f)
    diffs = [i for i, (a, b) in enumerate(zip(rows, golden.get("rows", []))) if a != b]
    print(f"cases={len(CASES)} diffs={len(diffs)}")
    for i in diffs[:6]:
        print("  -", CASES[i][:70])
    return 0 if not diffs else 1


if __name__ == "__main__":
    sys.exit(main())
