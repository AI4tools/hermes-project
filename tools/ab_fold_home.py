#!/usr/bin/env python3
"""A/B the C home folding against approval_home_fold, with the same spellings.

Python resolves the spellings (_home_spellings) and hands them to C, which only
folds text -- so this compares like for like: same spelling list, same command,
expected value from _fold_home_prefixes via _rewrite_resolved_*.
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys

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
    "rm -rf /home/alice/sub dir/file",
]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--bin", default="F:/Project/AI/hermes-native/build/fold_home.exe")
    ap.add_argument("--root", default=".")
    args = ap.parse_args()

    sys.path.insert(0, args.root)
    for k, v in PINNED_ENV.items():
        os.environ[k] = v
    try:
        from tools.approval_realpath_cache import clear_cache

        clear_cache()
    except Exception:
        pass

    from tools.approval_home_fold import _home_spellings, _fold_home_prefixes, _rewrite_resolved_user_home

    commands = list(CASES)
    rows = []
    expected = []
    for cmd in commands:
        home = os.environ["HOME"]
        spellings = _home_spellings([home], cmd)
        rows.append("|".join(spellings) + "\t" + cmd)
        expected.append(_fold_home_prefixes(cmd, spellings, "~"))

    path = "F:/Project/AI/hermes-native/third_party/fold_probe.txt"
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(r.replace("\n", " ") for r in rows) + "\n")

    res = subprocess.run([args.bin, "~", path], capture_output=True, text=True, encoding="utf-8")
    if res.returncode != 0:
        print("EXIT", res.returncode, res.stderr[-400:])
        return 1

    got = res.stdout.splitlines()
    diffs = [i for i, (a, b) in enumerate(zip(got, expected)) if a != b]
    print(f"cases={len(commands)} c_lines={len(got)} diffs={len(diffs)}")
    for i in diffs[:6]:
        print("  in:", repr(commands[i])[:64])
        print("   c:", repr(got[i])[:70])
        print("  py:", repr(expected[i])[:70])
    return 0 if not diffs and len(got) == len(commands) else 1


if __name__ == "__main__":
    sys.exit(main())
