"""Capability bits for tool dispatch (roadmap S1).

Three capabilities, and one rule: a tool is dispatched only when the *current
context* holds its capability. Nothing here changes existing behaviour —
``current_caps()`` defaults to all three, so an unmodified process dispatches
exactly as it did before; only code that opts into a narrower scope (``caps``)
sees refusals.

Deliberately static: the map is built once at import and never mutated at
runtime, because "a tool can be reclassified while the session runs" is how a
soul-mode scope quietly regains EXECUTE.
"""

from __future__ import annotations

import contextvars
import logging
from contextlib import contextmanager
from typing import FrozenSet, Iterable

OBSERVE = "OBSERVE"
PROPOSE = "PROPOSE"
EXECUTE = "EXECUTE"

ALL_CAPS: FrozenSet[str] = frozenset({OBSERVE, PROPOSE, EXECUTE})
SOUL_CAPS: FrozenSet[str] = frozenset({OBSERVE, PROPOSE})
STRICT_SOUL_CAPS: FrozenSet[str] = frozenset({PROPOSE})

#: Read-only surface. Anything not listed here is EXECUTE (deny-by-assumption:
#: a new tool is dangerous until someone classifies it).
CAPABILITY_MAP: dict[str, str] = {
    # observe: read the workspace / query state
    "read_file": OBSERVE,
    "grep": OBSERVE,
    "find_in_file": OBSERVE,
    "list_dir": OBSERVE,
    "list_files": OBSERVE,
    "search_files": OBSERVE,
    "file_status": OBSERVE,
    "find_symbol": OBSERVE,
    "git_status": OBSERVE,
    "git_log": OBSERVE,
    "git_diff": OBSERVE,
    # propose: produce a plan / patch without landing it
    "todo_write": PROPOSE,
    "todo_list": PROPOSE,
    "ask_user": PROPOSE,
    # execute: side effects
    "write_file": EXECUTE,
    "patch": EXECUTE,
    "apply_patch": EXECUTE,
    "terminal": EXECUTE,
    "shell": EXECUTE,
    "delegate_task": EXECUTE,
    "cronjob_manage": EXECUTE,
    "memory": EXECUTE,
    "browser_exec": EXECUTE,
    "computer_use": EXECUTE,
    "mcp.add": EXECUTE,
    "plugin.install": EXECUTE,
    "skill.install": EXECUTE,
}

#: Prefix rules for tool families that are registered dynamically (MCP servers,
#: plugins, skills). A new ``mcp__x__y`` tool is EXECUTE until proven otherwise.
PREFIX_RULES: tuple[tuple[str, str], ...] = (
    ("mcp.", EXECUTE),
    ("mcp__", EXECUTE),
    ("plugin.", EXECUTE),
    ("skill.", EXECUTE),
)

_current_caps: contextvars.ContextVar[FrozenSet[str]] = contextvars.ContextVar(
    "hermes_tool_caps", default=ALL_CAPS
)


def capability_for(name: str) -> str:
    """The capability a tool requires. Unclassified tools are EXECUTE."""
    cap = CAPABILITY_MAP.get(name)
    if cap:
        return cap
    for prefix, rule_cap in PREFIX_RULES:
        if name.startswith(prefix):
            return rule_cap
    return EXECUTE


def registry_frozen() -> bool:
    """S2: a context without EXECUTE may not *grow* the tool registry.

    Dispatch filtering (S1) only hides tools; this is the structural half: while
    a SOUL scope is active, ``register()`` refuses, so an MCP server or plugin
    cannot be re-attached behind the model's back.
    """
    return EXECUTE not in current_caps()


def current_caps() -> FrozenSet[str]:
    return _current_caps.get()


def set_caps(caps: Iterable[str]) -> contextvars.Token:
    """Narrow the ambient capability set; pair with ``_current_caps.reset(token)``."""
    return _current_caps.set(frozenset(caps))


@contextmanager
def capability_scope(caps: Iterable[str]):
    token = set_caps(caps)
    try:
        yield
    finally:
        _current_caps.reset(token)


def denied_result(name: str, required: str) -> dict:
    """The structured refusal handed back to the model (never a silent no-op:
    silence makes the model retry, a typed refusal makes it propose instead)."""
    return {
        "error": "capability_denied",
        "required": required,
        "tool": name,
        "granted": sorted(current_caps()),
        "hint": "This context is read-and-propose only. Produce a proposal instead of executing.",
    }


class RegistryFrozenError(RuntimeError):
    """Raised when a registry/config mutation is attempted without EXECUTE.

    Loud on purpose: a silent no-op leaves the caller believing the MCP server,
    plugin or skill it just "added" is attached.
    """


#: Mutations that must never run in a frozen (SOUL) context. Named so the audit
#: line and the refusal can say *what* was refused, not just "denied".
FROZEN_ACTIONS = (
    "mcp_add",
    "mcp_reload",
    "plugin_enable",
    "plugin_install",
    "skill_install",
    "skill_write",
    "tool_whitelist_write",
    "tool_register",
    "toolset_alias",
)


def assert_not_frozen(action: str, *, detail: str = "") -> None:
    """One gate for every registry/config mutation (S2).

    Raises :class:`RegistryFrozenError` when the current context lacks EXECUTE.
    Auditing happens here rather than at each call site, so a new mutation entry
    point cannot forget it.
    """
    if EXECUTE in current_caps():
        return

    logging.getLogger(__name__).warning(
        "[audit] action=%s outcome=registry_frozen caps=%s%s",
        action,
        sorted(current_caps()),
        (" detail=" + detail) if detail else "",
    )
    raise RegistryFrozenError(
        f"registry is frozen in this context: refusing {action} "
        f"(capabilities: {sorted(current_caps())})"
        + (f" [{detail}]" if detail else "")
    )
