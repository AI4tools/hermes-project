"""Capability bits for tool dispatch (roadmap S1)."""

from __future__ import annotations

import contextvars
import fnmatch
import logging
import os
import threading
import time
import uuid
from dataclasses import dataclass, field
from contextlib import contextmanager
from typing import FrozenSet, Iterable

OBSERVE = "OBSERVE"
PROPOSE = "PROPOSE"
EXECUTE = "EXECUTE"

ALL_CAPS: FrozenSet[str] = frozenset({OBSERVE, PROPOSE, EXECUTE})
SOUL_CAPS: FrozenSet[str] = frozenset({OBSERVE, PROPOSE})
STRICT_SOUL_CAPS: FrozenSet[str] = frozenset({PROPOSE})

CAPABILITY_MAP: dict[str, str] = {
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
    "todo_write": PROPOSE,
    "todo_list": PROPOSE,
    "ask_user": PROPOSE,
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

PREFIX_RULES: tuple[tuple[str, str], ...] = (
    ("mcp.", EXECUTE),
    ("mcp__", EXECUTE),
    ("plugin.", EXECUTE),
    ("skill.", EXECUTE),
)

_current_caps: contextvars.ContextVar[FrozenSet[str] | None] = contextvars.ContextVar(
    "hermes_tool_caps", default=None
)

_REQUIRE_GRANT_VALUES = {"1", "true", "yes", "on"}

def strict_mode() -> bool:
    """True when EXECUTE may only come from a grant (``HERMES_REQUIRE_GRANT``)."""
    return os.environ.get("HERMES_REQUIRE_GRANT", "").strip().lower() in _REQUIRE_GRANT_VALUES

def mode_name() -> str:
    return "strict" if strict_mode() else "staged"

def ambient_caps() -> FrozenSet[str]:
    """What a context has when it has not narrowed one explicitly."""
    return SOUL_CAPS if strict_mode() else ALL_CAPS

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
    """S2: a context without EXECUTE may not *grow* the tool registry."""
    explicit = _current_caps.get()

    if explicit is None:
        return False

    return EXECUTE not in explicit

def current_caps() -> FrozenSet[str]:
    caps = _current_caps.get()

    return ambient_caps() if caps is None else caps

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
    """The structured refusal handed back to the model (never a silent no-op:"""
    return {
        "error": "capability_denied",
        "required": required,
        "tool": name,
        "granted": sorted(current_caps()),
        "hint": "This context is read-and-propose only. Produce a proposal instead of executing.",
    }

class RegistryFrozenError(RuntimeError):
    """Raised when a registry/config mutation is attempted without EXECUTE."""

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
    """One gate for every registry/config mutation (S2)."""
    if not registry_frozen():
        return

    logging.getLogger(__name__).warning(
        "[audit] action=%s outcome=registry_frozen mode=%s caps=%s%s",
        action,
        mode_name(),
        sorted(current_caps()),
        (" detail=" + detail) if detail else "",
    )
    raise RegistryFrozenError(
        f"registry is frozen in this context: refusing {action} "
        f"(capabilities: {sorted(current_caps())})"
        + (f" [{detail}]" if detail else "")
    )

DENY_TOOLS: set[str] = set()

_WRITE_PATH_KEYS = ("file_path", "path", "target_path", "target", "destination", "directory", "dir")

@dataclass(frozen=True)
class GrantScope:
    """What a grant is allowed to touch. Empty ``tools`` means "nothing"."""

    write: tuple[str, ...] = ()
    tools: tuple[str, ...] = ("*",)
    devices: tuple[str, ...] = ()

    def allows_device(self, device_id: str) -> bool:
        """A device must be named explicitly (or granted ``*``)."""
        return any(pat == "*" or fnmatch.fnmatchcase(device_id, pat) for pat in self.devices)

    def allows_tool(self, name: str) -> bool:
        """Exact name, a glob, or a family prefix (``unity`` covers ``unity_*``)."""
        return any(
            pattern == "*"
            or fnmatch.fnmatchcase(name, pattern)
            or name.startswith(pattern)
            for pattern in self.tools
        )

    def allows_path(self, path: str) -> bool:
        if not self.write:
            return False
        candidate = os.path.normcase(os.path.abspath(path))
        for root in self.write:
            root_n = os.path.normcase(os.path.abspath(root))
            if candidate == root_n or candidate.startswith(root_n + os.sep):
                return True
        return False

@dataclass
class Grant:
    actor: str
    grants: frozenset[str] = frozenset({EXECUTE})
    scope: GrantScope = field(default_factory=GrantScope)
    ttl: float = 600.0
    budget: int = -1  # -1 = unlimited
    auto_demote: bool = True
    issued_at: float = field(default_factory=time.time)
    project: str = ""
    grant_id: str = field(default_factory=lambda: uuid.uuid4().hex[:12])
    revoked: bool = False
    used: int = 0

    def expired(self, now: float | None = None) -> bool:
        return ((now if now is not None else time.time()) - self.issued_at) >= self.ttl

    def exhausted(self) -> bool:
        return self.budget >= 0 and self.used >= self.budget

    def as_dict(self) -> dict:
        return {
            "grant_id": self.grant_id,
            "actor": self.actor,
            "project": self.project,
            "grants": sorted(self.grants),
            "scope": {"write": list(self.scope.write), "tools": list(self.scope.tools)},
            "ttl": self.ttl,
            "budget": self.budget,
            "used": self.used,
            "auto_demote": self.auto_demote,
        }

_grants: dict[str, Grant] = {}
_grant_lock = threading.Lock()
_current_grant: contextvars.ContextVar[Grant | None] = contextvars.ContextVar(
    "hermes_grant", default=None
)

def issue_grant(
    *,
    actor: str,
    grants: tuple[str, ...] | frozenset[str] = (EXECUTE,),
    scope: GrantScope | None = None,
    ttl: float = 600.0,
    budget: int = -1,
    auto_demote: bool = True,
    project: str = "",
    now: float | None = None,
) -> Grant:
    """Mint a credential. ``ttl`` is seconds from ``now``; ``budget`` counts calls."""
    grant = Grant(
        actor=str(actor or "unknown"),
        grants=frozenset(grants),
        scope=scope or GrantScope(),
        ttl=float(ttl),
        budget=int(budget),
        auto_demote=bool(auto_demote),
        issued_at=float(now if now is not None else time.time()),
        project=project or "",
    )
    with _grant_lock:
        _grants[grant.grant_id] = grant
    return grant

def current_grant() -> Grant | None:
    return _current_grant.get()

def revoke_grant(grant_id: str | None = None) -> int:
    """Revoke by id, or the current context's grant. Returns how many were revoked."""
    target = grant_id or (getattr(_current_grant.get(), "grant_id", None) or "")
    with _grant_lock:
        grant = _grants.get(target)
        if grant is None or grant.revoked:
            return 0
        grant.revoked = True
        return 1

def grant_session(grant: Grant):
    """Enter a grant context: caps become exactly what the grant grants."""
    return _grant_context(grant)

class _grant_context:
    def __init__(self, grant: Grant):
        self.grant = grant
        self._grant_token = None
        self._caps_token = None

    def __enter__(self):
        self._grant_token = _current_grant.set(self.grant)
        self._caps_token = _current_caps.set(frozenset(self.grant.grants))

        return self.grant

    def __exit__(self, *exc):
        if self._caps_token is not None:
            _current_caps.reset(self._caps_token)
        if self._grant_token is not None:
            _current_grant.reset(self._grant_token)

        return False

def enforcement_on() -> bool:
    """True when a call must present a grant."""
    if strict_mode():
        return True

    return _current_grant.get() is not None or os.environ.get("HERMES_GRANT_ENFORCE", "").strip() in {
        "1",
        "true",
        "yes",
    }

def _refuse(reason: str, grant: Grant | None, **extra) -> dict:
    payload = {"error": "grant_denied", "reason": reason, **extra}
    if grant is not None:
        payload["grant_id"] = grant.grant_id
        payload["actor"] = grant.actor
    logging.getLogger(__name__).warning(
        "[audit] action=grant outcome=%s mode=%s%s", reason, mode_name(), (" " + str(extra)) if extra else ""
    )

    return payload

def _demote(grant: Grant, reason: str) -> None:
    """Drop the context to SOUL the moment a grant stops covering the call."""
    if not grant.auto_demote:
        return
    _current_caps.set(SOUL_CAPS)
    logging.getLogger(__name__).warning(
        "[audit] action=grant outcome=auto_demote mode=%s reason=%s grant_id=%s actor=%s used=%s/%s",
        mode_name(),
        reason,
        grant.grant_id,
        grant.actor,
        grant.used,
        grant.budget,
    )

def _path_arg(args: dict) -> str | None:
    for key in _WRITE_PATH_KEYS:
        value = args.get(key)
        if isinstance(value, str) and value.strip():
            return value
    return None

def authorize(name: str, args: dict | None = None, *, now: float | None = None) -> dict | None:
    """``None`` = allowed; a dict = structured refusal."""
    if not enforcement_on():
        return None

    args = args if isinstance(args, dict) else {}

    if name in DENY_TOOLS or any(fnmatch.fnmatchcase(name, pat) for pat in DENY_TOOLS):
        return _refuse("denied_tool", _current_grant.get(), tool=name)

    grant = _current_grant.get()

    if grant is None:
        return _refuse("no_grant", None, tool=name)
    if _grants.get(getattr(grant, "grant_id", "")) is not grant:
        _demote(grant, "unknown_grant")

        return _refuse("unknown_grant", grant, tool=name)

    if getattr(grant, "revoked", False):
        _demote(grant, "revoked")

        return _refuse("revoked", grant, tool=name)
    if grant.expired(now):
        _demote(grant, "expired")

        return _refuse("expired", grant, tool=name)

    required = capability_for(name)
    if required not in grant.grants:
        return _refuse("capability_not_granted", grant, tool=name, required=required)

    if not grant.scope.allows_tool(name):
        return _refuse("tool_out_of_scope", grant, tool=name)

    path = _path_arg(args)
    if path is not None and not grant.scope.allows_path(path):
        return _refuse("path_out_of_scope", grant, tool=name, path=path)

    if is_device_tool(name):
        device_id = _device_arg(args)

        if not device_id:
            return _refuse("device_required", grant, tool=name)
        if not grant.scope.allows_device(device_id):
            return _refuse("device_unauthorized", grant, tool=name, device=device_id)

    with _grant_lock:
        if grant.exhausted():
            _demote(grant, "budget_exhausted")

            return _refuse("budget_exhausted", grant, tool=name, budget=grant.budget)
        grant.used += 1

    return None

HIGH_RISK_PREFIXES = ("terminal", "shell", "computer_use", "browser_exec", "mcp.", "mcp__")

DEVICE_TOOL_PREFIXES = ("unity", "adb", "browser", "computer_use", "mcp__unity", "mcp__adb",
                        "mcp__browser", "device_")

_DEVICE_ARG_KEYS = ("device_id", "device", "target_device", "serial")

def is_device_tool(name: str) -> bool:
    return any(name == prefix or name.startswith(prefix) for prefix in DEVICE_TOOL_PREFIXES)

def _device_arg(args: dict) -> str:
    for key in _DEVICE_ARG_KEYS:
        value = args.get(key)

        if isinstance(value, str) and value.strip():
            return value.strip()

    return ""

def approval_required(name: str) -> bool:
    """True when the call must also clear the human approval gate."""
    return any(name == prefix or name.startswith(prefix) for prefix in HIGH_RISK_PREFIXES)

def reset_runtime_state() -> None:
    """Drop every piece of per-context capability state."""
    _current_caps.set(None)
    _current_grant.set(None)
    with _grant_lock:
        _grants.clear()
