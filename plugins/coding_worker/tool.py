"""Tool schema and availability check for the ``coding_worker`` tool."""

from __future__ import annotations

from typing import Any, Dict

CODING_WORKER_SCHEMA: Dict[str, Any] = {
    "name": "coding_worker",
    "description": (
        "Delegate a self-contained coding task to local OpenCode. OpenCode runs in an isolated "
        "git worktree when the target directory is a local git repo and the local terminal "
        "backend is active; otherwise it edits the shared workspace (the result carries a "
        "warning). Progress streams into the subagent roster/live transcript, and the tool "
        "returns a structured JSON result: summary, OpenCode session id, changed files, diff "
        "stats, worktree status, permissions, and tools used. The worker's self-report is NOT "
        "verification: inspect the diff and run relevant tests before reporting done. If "
        "OpenCode asks for permission, the call fails closed with status='needs_approval' "
        "unless auto_approve=true is explicitly authorized for this call. Use "
        "continue_session with the returned opencode_session_id for follow-up fixes."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "goal": {
                "type": "string",
                "description": (
                    "Self-contained coding brief for the worker. Include scope, constraints, "
                    "and concrete acceptance criteria."
                ),
            },
            "context": {
                "type": "string",
                "description": (
                    "Optional extra context (existing behavior, file hints, error output, or "
                    "constraints the worker cannot infer from the repository)."
                ),
            },
            "directory": {
                "type": "string",
                "description": (
                    "Optional absolute repository/directory path to work in. Defaults to the "
                    "current session cwd (terminal_tool.get_session_cwd), else the process cwd."
                ),
            },
            "model": {
                "type": "string",
                "description": (
                    "Optional OpenCode model as 'provider/model' or 'provider/model#variant'. "
                    "Omit to use OpenCode's configured default. A bare model without '/' cannot "
                    "be sent over the HTTP API and uses the CLI fallback when available."
                ),
            },
            "agent": {
                "type": "string",
                "description": "Optional OpenCode agent name. Omit to use OpenCode's default agent.",
            },
            "timeout_seconds": {
                "type": "integer",
                "minimum": 10,
                "maximum": 390,
                "default": 300,
                "description": (
                    "Maximum wall-clock seconds for the OpenCode turn (10-390, default 300; "
                    "stays under Hermes's generic sequential tool deadline)."
                ),
            },
            "worktree": {
                "type": "boolean",
                "default": True,
                "description": (
                    "Use an isolated git worktree when the directory is a local git repo and "
                    "the local terminal backend is active (default true). Disable to work "
                    "directly in the shared workspace."
                ),
            },
            "auto_approve": {
                "type": "boolean",
                "default": False,
                "description": (
                    "Default false. Only set true when the user has authorized OpenCode to act "
                    "without per-action approval; replies 'once' to OpenCode permission requests "
                    "(HTTP) or passes --auto to the CLI."
                ),
            },
            "continue_session": {
                "type": "string",
                "description": (
                    "Optional existing OpenCode session id to continue for follow-up fixes "
                    "(use the opencode_session_id returned by a previous call)."
                ),
            },
        },
        "required": ["goal"],
        "additionalProperties": False,
    },
}


def check_coding_worker_requirements() -> bool:
    """True iff OpenCode looks locally usable, without any network call.

    Valid local service state file exists, or the OpenCode CLI resolves
    (``OPENCODE_BIN`` env var or ``opencode`` on PATH).
    """
    try:
        from . import opencode

        if opencode.discover_service() is not None:
            return True
        return bool(opencode.resolve_cli_command())
    except Exception:
        return False
