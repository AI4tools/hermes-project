"""Inspect a delegated worktree and prune it only when it is provably clean."""

from __future__ import annotations

import os
import subprocess


def _fallback_payload(info: dict) -> dict:
    return {
        "path": info.get("path", ""),
        "branch": info.get("branch", ""),
        "commits": 0,
        "dirty": False,
        "pruned": False,
    }


def _clean_path(raw: str) -> str:
    raw = raw.strip()
    if len(raw) >= 2 and raw[0] == '"' and raw[-1] == '"':
        raw = raw[1:-1]
    return raw


def _git(workdir: str, args: list[str]):
    from hermes_cli._subprocess_compat import harden_git_argv, noninteractive_repo_git_env

    git_env = noninteractive_repo_git_env(workdir)
    return subprocess.run(
        ["git", *harden_git_argv(args)],
        cwd=workdir,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        stdin=subprocess.DEVNULL,
        timeout=30,
        check=False,
        env=git_env or None,
    )


def _parse_status_paths(stdout: str) -> list[str]:
    paths: list[str] = []
    for line in stdout.splitlines():
        if not line.strip() or len(line) <= 3:
            continue
        raw = line[3:]
        if " -> " in raw:
            raw = raw.rsplit(" -> ", 1)[-1]
        path = _clean_path(raw)
        if path:
            paths.append(path)
    return paths


def inspect_worktree(info: dict) -> tuple[dict, list[str], dict | None]:
    """Return (payload, files_changed, diff_stat) for a delegated worktree."""
    try:
        from tools.subagent_worktree import finalize_subagent_worktree

        payload = finalize_subagent_worktree(info, prune=False)
    except Exception as exc:
        payload = _fallback_payload(info)
        payload["inspection_failed"] = True
        payload["note"] = f"git inspection failed ({exc}); worktree kept for manual review."
    workdir = info.get("path", "")
    base = info.get("base_commit", "")
    if not workdir or not base or not os.path.isdir(workdir):
        return payload, [], None

    files: set[str] = set()
    try:
        res = _git(workdir, ["status", "--porcelain", "--untracked-files=all"])
        if res.returncode == 0:
            files.update(_parse_status_paths(res.stdout))
    except Exception:
        pass
    try:
        res = _git(workdir, ["diff", "--name-only", base, "HEAD"])
        if res.returncode == 0:
            for line in res.stdout.splitlines():
                path = _clean_path(line)
                if path:
                    files.add(path)
    except Exception:
        pass

    files_changed = sorted(files)
    diff_stat = None
    try:
        res = _git(workdir, ["diff", "--numstat", base, "--"])
        if res.returncode == 0:
            insertions = deletions = 0
            for line in res.stdout.splitlines():
                parts = line.split("\t")
                if len(parts) < 2:
                    continue
                if parts[0].isdigit():
                    insertions += int(parts[0])
                if parts[1].isdigit():
                    deletions += int(parts[1])
            diff_stat = {
                "files": len(files_changed),
                "insertions": insertions,
                "deletions": deletions,
            }
    except Exception:
        diff_stat = None
    return payload, files_changed, diff_stat


def _ensure_kept_note(payload: dict, info: dict) -> None:
    path = info.get("path", "") or payload.get("path", "")
    branch = info.get("branch", "") or payload.get("branch", "")
    kept = f"Worktree kept at {path} (branch {branch}) for Hermes review."
    note = payload.get("note")
    if isinstance(note, str) and note:
        if "kept at" in note.lower() and path in note and branch in note:
            return
        payload["note"] = f"{note} {kept}"
    else:
        payload["note"] = kept


def prune_if_clean(info: dict, payload: dict) -> dict:
    """Prune only a worktree proven clean with zero commits; otherwise keep it."""
    try:
        if (
            payload.get("inspection_failed")
            or payload.get("dirty")
            or (payload.get("commits") or 0) > 0
        ):
            payload["kept"] = True
            _ensure_kept_note(payload, info)
            return payload
        from tools.subagent_worktree import finalize_subagent_worktree

        try:
            return finalize_subagent_worktree(info, prune=True)
        except Exception:
            return payload
    except Exception:
        return payload
