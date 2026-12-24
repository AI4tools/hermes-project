#!/usr/bin/env python3
"""Memory comparison: the Python detector vs the C components.

Two questions worth answering separately:
  * process footprint — RSS of a Python process that imports and runs the detector,
    versus the peak working set of a C binary doing the equivalent scan;
  * added footprint — how much a C module costs once it is loaded INTO the Hermes
    process (PCRE2 static lib + utf8proc tables + rule table), because that is the
    number that decides whether porting is even shippable.
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys

import psutil


def mib(n: int) -> str:
    return f"{n / (1024 * 1024):.1f} MiB"


def python_footprint(corpus: str) -> None:
    base = psutil.Process().memory_info().rss
    import time

    t0 = time.perf_counter()
    from tools.approval_detection import detect_hardline_command

    after_import = psutil.Process().memory_info().rss
    cmds = [ln.rstrip("\n") for ln in open(corpus, encoding="utf-8") if ln.strip()]
    peak = after_import
    for cmd in cmds:
        detect_hardline_command(cmd)
        peak = max(peak, psutil.Process().memory_info().rss)
    elapsed = (time.perf_counter() - t0) * 1000

    print("python detector")
    print(f"  rss before import : {mib(base)}")
    print(f"  rss after import  : {mib(after_import)}  (+{mib(after_import - base)} for the module graph)")
    print(f"  peak while running: {mib(peak)}")
    print(f"  corpus run        : {elapsed:.0f} ms for {len(cmds)} commands")


def c_footprint(binary: str, args: list[str], label: str) -> None:
    proc = subprocess.Popen([binary] + args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    p = psutil.Process(proc.pid)
    peak = 0
    while proc.poll() is None:
        try:
            peak = max(peak, p.memory_info().rss)
        except psutil.Error:
            break
    proc.wait()
    print(f"{label}\n  peak rss          : {mib(peak)}")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--corpus", default="corpus/commands.txt")
    ap.add_argument("--native-dir", default="F:/Project/AI/hermes-native/build")
    args = ap.parse_args()

    sys.path.insert(0, ".")
    python_footprint(args.corpus)
    print()

    probe = os.path.join(args.native_dir, "hxs.exe")
    if os.path.exists(probe):
        c_footprint(probe, ["shellscan", "--corpus", args.corpus, "--subst", "uq",
                            "--brace", "--comments", "--quiet", "--repeat", "20"],
                    "C shell_scan (hxs, 20 passes over the corpus)")
    norm = os.path.join(args.native_dir, "hx_normalize.exe")
    if os.path.exists(norm):
        c_footprint(norm, ["(?:\\x1b\\[[0-9;?]*[A-Za-z])", "\\$\\{IFS\\b[^}]*\\}|\\$IFS\\b",
                           "F:/Project/AI/hermes-native/third_party/normalize_probe.txt"],
                    "C normalize (hx_normalize, 367 commands)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
