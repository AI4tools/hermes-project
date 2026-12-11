#!/usr/bin/env python3
"""Stage 0 (gateway): attribute the Python gateway's RSS to modules.

Each candidate is imported in a FRESH interpreter; the RSS delta over a bare
interpreter (plus psutil) is reported. Read-only: nothing touches the running
gateway.
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys

CANDIDATES = [
    ("hermes_constants", "基础常量"),
    ("tools.approval_detection", "审批检测器（157 条规则已编译）"),
    ("agent.auxiliary_client", "辅助模型客户端"),
    ("agent.context_compressor", "上下文压缩"),
    ("gateway.run", "gateway 主循环"),
    ("persistence", "state.db 持久层"),
    ("plugins.platforms.discord", "Discord 适配器"),
    ("plugins.platforms.slack", "Slack 适配器"),
    ("plugins.platforms.telegram", "Telegram 适配器"),
    ("plugins.platforms.feishu", "飞书适配器"),
    ("tools.mcp_tool", "MCP 工具层"),
]

PROBE = """
import os, sys
sys.path.insert(0, os.getcwd())   # PYTHONPATH would shadow psutil on this portable build
def rss():
    import psutil
    return psutil.Process().memory_info().rss
base = rss()
try:
    __import__(sys.argv[1])
    after = rss()
    print("OK", base, after)
except BaseException as exc:
    print("ERR", type(exc).__name__, str(exc)[:120].replace(chr(10), " "))
"""


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default="F:/app/office/hermes/hermes-agent")
    ap.add_argument("--python", default=sys.executable)
    args = ap.parse_args()

    env = dict(os.environ)

    print(f"{'module':34s} {'dRSS':>9s}  note")
    print("-" * 76)
    total = 0.0
    for module, note in CANDIDATES:
        res = subprocess.run([args.python, "-c", PROBE, module],
                             capture_output=True, text=True, cwd=args.root, env=env)
        line = res.stdout.strip().splitlines()[-1] if res.stdout.strip() else ""
        if line.startswith("OK"):
            _, base, after = line.split()
            delta = (int(after) - int(base)) / 1048576
            total += delta
            print(f"{module:34s} {delta:8.1f}M  {note}")
        elif line.startswith("ERR"):
            _, kind, msg = line.split(" ", 2)
            print(f"{module:34s} {'FAIL':>9s}  {kind}: {msg[:40]}")
        else:
            print(f"{module:34s} {'FAIL':>9s}  no output (exit {res.returncode})")
    print("-" * 76)
    print(f"{'total (additive)':34s} {total:8.1f}M")
    return 0


if __name__ == "__main__":
    sys.exit(main())
