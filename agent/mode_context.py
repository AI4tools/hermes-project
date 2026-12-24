"""Code/Plan posture for a session's tool surface.

Plan mode is a *tool-name* restriction, not a toolset one: ``file`` ships ``read_file``
together with ``write_file``, and ``coding`` ships ``terminal`` next to ``read_file``.
The gateway sets this context for the agent it builds; ``agent_init._load_tools`` reads it
once and the resulting tool list (plus the tool_search catalog, which is assembled from that
same list) simply does not contain the mutating names.
"""
from __future__ import annotations

from contextlib import contextmanager
from contextvars import ContextVar

# Tools plan mode removes. Reads and research stay: read_file/search_files, web, todo,
# clarify, skills, session_search, vision. `patch` is a write path and goes with write_file;
# `terminal`/`execute_code` can mutate anything; the browser automation pair can submit forms;
# `delegate_task` would hand the work to a child that is not plan-restricted.
PLAN_DISABLED_TOOLS = frozenset({
    "write_file",
    "patch",
    "terminal",
    "execute_code",
    "process_manage",
    "browser_cdp",
    "browser_exec",
    "browser_dialog",
    "browser_vault",
    "delegate_task",
})

_PLAN_MODE: ContextVar[bool] = ContextVar("hermes_plan_mode", default=False)


def plan_mode_active() -> bool:
    """True when the tools being built belong to a plan-mode (read-only) session."""
    return bool(_PLAN_MODE.get())


def disabled_tools_for_mode() -> tuple[str, ...]:
    """Tool names the current posture forbids (sorted, for stable cache keys)."""
    return tuple(sorted(PLAN_DISABLED_TOOLS)) if plan_mode_active() else ()


@contextmanager
def plan_mode_scope(active: bool):
    """Bind the posture for one agent build / turn."""
    token = _PLAN_MODE.set(bool(active))
    try:
        yield
    finally:
        _PLAN_MODE.reset(token)
