#!/usr/bin/env python3
"""M1 baseline: measure the Python approval detector on a real corpus.

Corpus source: string literals inside tests/tools/test_approval*.py (48 files),
plus a set of benign commands so the negative rate is represented.

Outputs: corpus size, per-command latency, and the number of compiled patterns,
so we can decide whether a native matcher can plausibly win.
"""

from __future__ import annotations

import argparse
import glob
import os
import re
import statistics
import sys
import time

CMD_HINTS = ("rm ", "del ", "format", "remove-item", "powershell", "cmd /c", "git clean",
             "mkfs", "dd if=", "> /dev", "sudo ", "chmod", "rmdir", "shutdown", "taskkill")

LITERAL_RE = re.compile(r'"((?:[^"\\]|\\.){3,200})"|\'((?:[^\'\\]|\\.){3,200})\'')

BENIGN = [
    "ls -la", "git status", "npm run build", "python -m pytest tests/tools -q",
    "node scripts/build.mjs", "git diff --stat", "rg --files src", "cat README.md",
    "powershell -NoProfile -Command \"Get-Date\"", "taskkill /IM notepad.exe",
    "git log --oneline -5", "npm test", "tsc -p tsconfig.json --noEmit",
]


def harvest(root: str) -> list[str]:
    out: list[str] = []
    for path in glob.glob(os.path.join(root, "tests/tools/test_approval*.py")):
        text = open(path, encoding="utf-8", errors="ignore").read()
        for a, b in LITERAL_RE.findall(text):
            s = a or b
            if not s or "\n" in s:
                continue
            low = s.lower()
            if any(h in low for h in CMD_HINTS):
                out.append(s)
    out.extend(BENIGN)
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--hermes", default="F:/app/office/hermes/hermes-agent")
    ap.add_argument("--corpus-out", default="corpus/commands.txt")
    args = ap.parse_args()

    sys.path.insert(0, args.hermes)
    os.chdir(args.hermes)

    from tools.approval_detection import detect_hardline_command  # noqa: E402

    cmds = harvest(args.hermes)
    print(f"corpus: {len(cmds)} commands")

    os.makedirs(os.path.dirname(args.corpus_out) or ".", exist_ok=True)
    with open(args.corpus_out, "w", encoding="utf-8") as f:
        for c in cmds:
            f.write(c.replace("\n", " ") + "\n")

    # warm up (regex compilation, caches)
    for c in cmds[:50]:
        detect_hardline_command(c)

    samples = []
    hits = 0
    for _ in range(5):
        t0 = time.perf_counter()
        for c in cmds:
            verdict = detect_hardline_command(c)
            if verdict:
                hits += 1
        samples.append((time.perf_counter() - t0) * 1000)

    best = min(samples)
    per_cmd_us = best * 1000 / len(cmds)
    print(f"python: best_total={best:.1f} ms  per_command={per_cmd_us:.1f} us  "
          f"(median of 5 runs: {statistics.median(samples):.1f} ms)")
    print(f"flagged on a full pass: {hits // 5}/{len(cmds)}")

    return 0


if __name__ == "__main__":
    sys.exit(main())
