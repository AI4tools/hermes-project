#!/usr/bin/env python3
"""Freeze the heredoc masking layer (P4.2 item 1 gate).

`heredoc_scan_sources` is 15 lines but sits on a whole heredoc subsystem: bodies a
data consumer writes may REPLACE the command, bodies a code consumer runs may only
be ADDED, and the terminator line must survive or an opener pairs with a later
heredoc and hides the commands in between. Freezing both consumer modes plus the
final 3-tuple gives the C port an exact target.

usage:
  python tools/freeze_heredoc_golden.py --write
  python tools/freeze_heredoc_golden.py
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys

GOLDEN = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                      "tests", "tools", "fixtures", "heredoc_golden.json")

PROBES = [
    "cat <<'EOF'\nsudo reboot\nEOF",
    "cat <<EOF\nrm -rf /\nEOF\nrm -rf /tmp/x",
    "cat <<-EOF\n\tsudo reboot\n\tEOF\necho done",
    "bash <<EOF\nsudo reboot\nEOF",
    "cat <<EOF | sh\nsudo reboot\nEOF",
    "ssh host <<EOF\nrm -rf /\nEOF",
    "python - <<'PY'\nimport os\nPY",
    "osascript <<'APPLESCRIPT'\nbeep\nAPPLESCRIPT",
    "cat > job.sh <<'EOF'\nrm -rf /\nEOF\nbash job.sh",
    "cat <<EOF\nunterminated body",
    "cat <<'EOF'\nit's a quote\nEOF\nrm -rf /tmp/x",
    "cat <<EOF;\nrm -rf /tmp/x\nEOF",
    "echo $((1<<2))",
    "cat <<\"EOF\"\nsudo reboot\nEOF",
]


def digest_str(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8", "surrogatepass")).hexdigest()


def digest_tuple(items) -> str:
    h = hashlib.sha256()
    for item in items:
        h.update(item.encode("utf-8", "surrogatepass"))
        h.update(b"\x1e")
    h.update(f"#n={len(items)}".encode("utf-8"))
    return h.hexdigest()


def build(commands: list[str]) -> dict:
    from tools.approval_detection import _SHELL_NAMES_RE
    from tools.approval_fetch_exec import heredoc_scan_sources
    from tools.shell_heredoc import mask_heredoc_bodies_for_shell_scan

    data, code, sources, sources_floors = [], [], [], []
    for cmd in commands:
        try:
            data.append(digest_str(mask_heredoc_bodies_for_shell_scan(cmd, code_consumers=False)))
            code.append(digest_str(mask_heredoc_bodies_for_shell_scan(cmd, code_consumers=True)))
            sources.append(digest_tuple(heredoc_scan_sources(cmd, _SHELL_NAMES_RE)))
            sources_floors.append(
                digest_tuple(heredoc_scan_sources(cmd, _SHELL_NAMES_RE, floors=True)))
        except Exception as exc:
            tag = f"raised:{type(exc).__name__}"
            data.append(tag)
            code.append(tag)
            sources.append(tag)
            sources_floors.append(tag)

    return {"commands": len(commands), "data": data, "code": code,
            "sources": sources, "sources_floors": sources_floors}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--corpus", default="corpus/commands.txt")
    ap.add_argument("--write", action="store_true")
    args = ap.parse_args()

    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    os.chdir(root)
    sys.path.insert(0, root)

    commands = [ln.rstrip("\n") for ln in open(args.corpus, encoding="utf-8") if ln.strip()]
    commands += PROBES
    fresh = build(commands)

    raised = sum(1 for lane in ("data", "code", "sources", "sources_floors")
                 for value in fresh[lane] if isinstance(value, str) and value.startswith("raised:"))
    if raised:
        print(f"INVALID GATE: {raised} lane entries raised instead of producing a value")
        return 1

    if args.write:
        os.makedirs(os.path.dirname(GOLDEN), exist_ok=True)
        with open(GOLDEN, "w", encoding="utf-8") as f:
            json.dump({"cases": commands, **fresh}, f, indent=0, sort_keys=True)
        print(f"wrote {GOLDEN}: {fresh['commands']} commands x 4 lanes")
        return 0

    with open(GOLDEN, encoding="utf-8") as f:
        golden = json.load(f)
    diffs = 0
    for lane in ("data", "code", "sources", "sources_floors"):
        for idx, (a, b) in enumerate(zip(fresh[lane], golden.get(lane, []))):
            if a != b:
                diffs += 1
                if diffs <= 6:
                    print("  -", lane, idx, repr(commands[idx])[:60])
    print(f"commands={fresh['commands']} diffs={diffs}")
    return 0 if not diffs else 1


if __name__ == "__main__":
    sys.exit(main())
