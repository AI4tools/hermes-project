"""Orchestration for the coding_worker tool: worktree, bridge, OpenCode, result."""

from __future__ import annotations

import json
import os
import time
import uuid
from pathlib import Path
from typing import Any, Optional

VERIFICATION = (
    "Worker self-report is not verification. Hermes must inspect the diff and "
    "run tests before reporting done."
)


def _json(data: dict[str, Any]) -> str:
    return json.dumps(data, ensure_ascii=False)


def _failure(error: str, **extra: Any) -> str:
    return _json({"ok": False, "status": "failed", "worker": "opencode", "error": error, **extra})


def _str_or_none(value: Any) -> Optional[str]:
    if isinstance(value, str) and value.strip():
        return value.strip()
    return None


def _resolve_directory(args: dict[str, Any], task_id: Any) -> Optional[Path]:
    raw = args.get("directory")
    if not raw and task_id:
        try:
            from tools.terminal_tool import get_session_cwd

            raw = get_session_cwd(task_id)
        except Exception:
            raw = None
    raw = raw or os.getcwd()
    try:
        path = Path(str(raw)).expanduser().resolve()
    except Exception:
        return None
    return path if path.exists() and path.is_dir() else None


def _timeout_seconds(args: dict[str, Any]) -> int:
    try:
        value = int(args.get("timeout_seconds") or 300)
    except Exception:
        value = 300
    return max(10, min(390, value))


def _truncate(text: str, limit: int = 12000) -> str:
    if len(text) <= limit:
        return text
    return text[:limit] + "\n...[truncated]"


def _worktree_setup(directory: Path, subagent_id: str, requested: bool) -> tuple[Optional[dict], list[str]]:
    warnings: list[str] = []
    if not requested:
        warnings.append("Worktree isolation disabled; ran in the shared workspace where edits affect the working tree directly.")
        return None, warnings
    try:
        from tools import subagent_worktree

        if not subagent_worktree.local_backend_active():
            warnings.append("Worktree isolation skipped: terminal backend is not local.")
            return None, warnings
        info = subagent_worktree.create_subagent_worktree(str(directory), subagent_id=subagent_id)
        if not info or not info.get("path"):
            warnings.append("Ran in the shared workspace (no git worktree created); edits affect the working tree directly.")
            return None, warnings
        return info, warnings
    except Exception as exc:
        warnings.append(f"Worktree creation failed ({exc}); ran in the shared workspace.")
        return None, warnings


def _inspect_after_run(info: Optional[dict], warnings: list[str]) -> tuple[Optional[dict], list[str], Optional[dict]]:
    if not info:
        return None, [], None
    try:
        from .git_inspect import inspect_worktree, prune_if_clean

        payload, files, diff_stat = inspect_worktree(info)
        payload = prune_if_clean(info, payload)
        if payload.get("pruned"):
            files = []
            diff_stat = {"files": 0, "insertions": 0, "deletions": 0}
        return payload, files, diff_stat
    except Exception as exc:
        warnings.append(f"Worktree inspection failed: {exc}")
        return {"path": info.get("path", ""), "branch": info.get("branch", ""), "kept": True}, [], None


def _failed_outcome(error: str) -> dict[str, Any]:
    return {
        "status": "failed",
        "summary": "",
        "session_id": None,
        "transport": "http",
        "error": error,
        "permissions": [],
        "tools_used": [],
    }


def handle_coding_worker(args: dict[str, Any], **kw: Any) -> str:
    """Handle one coding_worker tool call and return a structured JSON string."""
    started = time.monotonic()
    args = args if isinstance(args, dict) else {}
    raw_goal = args.get("goal")
    if not isinstance(raw_goal, str) or not raw_goal.strip():
        return _failure("goal is required and must be a non-empty string")
    goal = raw_goal.strip()

    directory = _resolve_directory(args, kw.get("task_id"))
    if directory is None:
        return _failure(f"directory not found or not a directory: {args.get('directory') or kw.get('task_id')}")

    timeout_seconds = _timeout_seconds(args)
    model = _str_or_none(args.get("model"))
    agent = _str_or_none(args.get("agent"))
    continue_session = _str_or_none(args.get("continue_session"))
    context = args.get("context") if isinstance(args.get("context"), str) else None
    worktree_requested = args.get("worktree", True)
    if not isinstance(worktree_requested, bool):
        worktree_requested = True
    auto_approve = bool(args.get("auto_approve", False))

    subagent_id = f"coding_{uuid.uuid4().hex[:8]}"
    delegation_id = subagent_id
    info, warnings = _worktree_setup(directory, subagent_id, worktree_requested)
    workdir = str(info["path"] if info and info.get("path") else directory)
    prompt = build_prompt(goal, context, info)

    outcome = _failed_outcome("coding_worker did not run")
    bridge = None
    try:
        from .bridge import CodingWorkerBridge

        bridge = CodingWorkerBridge(subagent_id, delegation_id, goal, model, _str_or_none(kw.get("session_id")))
        with bridge:
            try:
                from .opencode import run_opencode

                outcome = run_opencode(
                    prompt=prompt,
                    workdir=workdir,
                    model=model,
                    agent=agent,
                    timeout_seconds=timeout_seconds,
                    auto_approve=auto_approve,
                    continue_session=continue_session,
                    on_progress=bridge.on_progress,
                    on_session_ready=bridge.on_session_ready,
                    stop_event=bridge.stop_event,
                )
            except Exception as exc:
                outcome = _failed_outcome(f"OpenCode run failed: {exc}")
            try:
                bridge.finish(str(outcome.get("status") or "failed"), outcome.get("error"))
            except Exception:
                pass
    except Exception as exc:
        outcome = _failed_outcome(f"coding worker bridge failed: {exc}")
        if bridge is not None:
            try:
                bridge.finish("failed", str(exc))
            except Exception:
                pass

    payload, files_changed, diff_stat = _inspect_after_run(info, warnings)
    status = str(outcome.get("status") or "failed")
    error = outcome.get("error")
    notes = list(warnings)
    if payload and payload.get("note"):
        note = str(payload["note"])
        if not any(note in existing for existing in notes):
            notes.append(note)
    result: dict[str, Any] = {
        "ok": status == "succeeded",
        "status": status,
        "worker": "opencode",
        "transport": outcome.get("transport") or "http",
        "opencode_session_id": outcome.get("session_id"),
        "summary": _truncate(str(outcome.get("summary") or "")),
        "error": error,
        "permissions": outcome.get("permissions") or [],
        "tools_used": outcome.get("tools_used") or [],
        "directory": workdir,
        "worktree": payload,
        "files_changed": files_changed,
        "diff_stat": diff_stat,
        "duration_seconds": round(time.monotonic() - started, 2),
        "subagent_id": subagent_id,
        "verification": VERIFICATION,
    }
    deduped_notes = list(dict.fromkeys(n for n in notes if n))
    if deduped_notes:
        result["note"] = " ".join(deduped_notes)
    return _json(result)


def build_prompt(goal: str, context: Optional[str], info: Optional[dict]) -> str:
    from .prompt import build_worker_prompt

    return build_worker_prompt(goal, context, info)
