"""S7b (in-process) — every session gets its own workspace, and cannot leave it."""

from __future__ import annotations

import os
import shutil
from pathlib import Path
from typing import Mapping, Protocol, runtime_checkable

from gateway.session_key import EMPTY_SCOPE, parse_key

ENV_FLAG = "HERMES_EXEC_DOMAIN"

class DomainEscape(RuntimeError):
    """A path resolved outside the session's workspace."""

    code = "domain_escape"

    def __init__(self, path, root):
        self.path = str(path)
        self.root = str(root)
        super().__init__(
            f"path {self.path!r} is outside this session's workspace {self.root!r}"
        )

def enabled() -> bool:
    return os.environ.get(ENV_FLAG, "").strip().lower() in {"1", "true", "yes", "on"}

def _home() -> Path:
    home = os.environ.get("HERMES_HOME", "").strip()

    return Path(home) if home else Path.home() / ".hermes"

def _safe(part: str) -> str:
    """A single path component: no separators, no traversal, no drive letters."""
    cleaned = "".join(ch if ch.isalnum() or ch in "-_." else "_" for ch in (part or ""))
    cleaned = cleaned.strip(".")

    return cleaned or "-"

def workspace_root(session_key: str) -> Path:
    """``<home>/workspaces/<tenant>/<region>/<device>/<session>/`` for a session key."""
    scope, session_id = parse_key(session_key or "")
    scope = scope if scope is not None else EMPTY_SCOPE

    return (
        _home()
        / "workspaces"
        / _safe(scope.tenant)
        / _safe(scope.region)
        / _safe(scope.device)
        / _safe(session_id)
    )

def ensure(session_key: str) -> Path:
    """Create the workspace lazily and return it."""
    root = workspace_root(session_key)
    root.mkdir(parents=True, exist_ok=True)

    return root

def confine(path, session_key: str, *, create_parent: bool = True) -> Path:
    """Resolve *path* inside the session workspace or raise :class:`DomainEscape`."""
    root = ensure(session_key) if create_parent else workspace_root(session_key)
    candidate = Path(str(path))

    if candidate.is_absolute():
        resolved = Path(os.path.realpath(candidate))
    else:
        resolved = Path(os.path.realpath(root / candidate))

    root_real = Path(os.path.realpath(root))

    if resolved != root_real and root_real not in resolved.parents:
        raise DomainEscape(path, root_real)

    if create_parent and resolved != root_real:
        resolved.parent.mkdir(parents=True, exist_ok=True)

    return resolved

def forget(session_key: str) -> bool:
    """Drop a session's workspace."""
    root = workspace_root(session_key)

    if not root.exists():
        return False
    shutil.rmtree(root, ignore_errors=True)

    return True

PATH_ARG_KEYS = ("file_path", "path", "target_path", "target")
CWD_ARG_KEYS = ("cwd", "workdir", "working_directory")


import os
from pathlib import Path



class Escape(RuntimeError):
    """Raised when a path lies outside the caller's execution domain."""


@runtime_checkable
class ExecBackend(Protocol):
    name: str

    def root(self, session_key: str) -> Path: ...

    def confine(self, path, session_key: str, *, create_parent: bool = True) -> Path: ...

    def cleanup(self, session_key: str) -> bool: ...

    def describe(self) -> str: ...


class LocalFSBackend:
    """Today's behaviour: per-session directory under HERMES_HOME/workspaces.

    Delegates to :mod:`gateway.exec_domain` so S7b semantics (and its tests) keep
    holding; this class adds no policy of its own.
    """

    name = "local"

    def root(self, session_key: str) -> Path:
        from gateway import exec_domain

        return exec_domain.workspace_root(session_key)

    def confine(self, path, session_key: str, *, create_parent: bool = True) -> Path:
        from gateway import exec_domain

        try:
            return exec_domain.confine(path, session_key, create_parent=create_parent)
        except exec_domain.DomainEscape as exc:  # re-raise in the neutral vocabulary
            raise Escape(str(exc)) from exc

    def cleanup(self, session_key: str) -> bool:
        from gateway import exec_domain

        return exec_domain.forget(session_key)

    def describe(self) -> str:
        return "local-fs: HERMES_HOME/workspaces/<tenant>/<region>/<device>/<session>"


class NullBackend:
    """Test / dry-run backend: no filesystem, every confinement refused.

    It exists so the contract can be exercised without touching disk, and so a
    deliberately broken deployment ("no execution domain at all") is expressible.
    """

    name = "null"

    def root(self, session_key: str) -> Path:
        return Path("null://exec-domain") / (session_key or "unknown")

    def confine(self, path, session_key: str, *, create_parent: bool = True) -> Path:
        raise Escape(f"null backend has no execution domain ({path!r})")

    def cleanup(self, session_key: str) -> bool:
        return True  # nothing to remove, so cleanup is vacuously idempotent

    def describe(self) -> str:
        return "null: no filesystem writes are permitted"


_BACKENDS: dict[str, type] = {"local": LocalFSBackend, "local-fs": LocalFSBackend, "null": NullBackend, "none": NullBackend}

_BACKEND_ENV = "HERMES_EXEC_BACKEND"


def _audit(line: str) -> None:
    try:
        print(f"[audit] {line}", flush=True)
    except Exception:  # pragma: no cover - audit must never break a call
        pass


def get_backend(env: Mapping[str, str] | None = None) -> ExecBackend:
    """Resolve the backend from ``HERMES_EXEC_BACKEND`` (default ``local``).

    An unknown value is not an error: it falls back to ``local`` and says so in the
    audit log, because refusing to boot over a typo'd env var is worse than running
    with the documented default.
    """
    source = os.environ if env is None else env
    raw = (source.get(_BACKEND_ENV) or "").strip().lower()
    if not raw:
        return LocalFSBackend()
    cls = _BACKENDS.get(raw)
    if cls is None:
        _audit(f"action=exec_backend outcome=unknown_backend value={raw!r} fallback=local")
        return LocalFSBackend()
    return cls()


def reset_cache() -> None:
    """Compatibility hook: backends are stateless, nothing to clear."""


__all__ = ["Escape", "ExecBackend", "LocalFSBackend", "NullBackend", "get_backend", "reset_cache"]
