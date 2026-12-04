"""Execution-domain backends (roadmap S8).

Why this exists
---------------
S7b put every session in its own workspace and made path escapes a hard error, but
the implementation is welded to ``gateway.exec_domain``. S7c (containers) and any
future remote executor would otherwise have to edit call sites. The backend is the
seam: the *strategy* (unique root, escape rejection, idempotent cleanup) lives here,
the *mechanism* (local filesystem today, a container mount or a remote box later)
lives in a backend class.

Contract every backend must satisfy
-----------------------------------
* ``root(session_key)`` — one stable directory per session key, derived only from
  that key (two sessions can never share it);
* ``confine(path, session_key)`` — return an absolute path inside that root, or
  raise ``Escape``; ``..``, absolute paths outside the root, and symlinks that
  point out of it all count as escapes;
* ``cleanup(session_key)`` — remove the session's files, idempotent (missing is
  success);
* ``describe()`` — short human string for logs/audit.

OS differences (drive letters, case-insensitive comparison, symlink semantics) are
the *backend's* business. Callers only ever see the contract above.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Mapping, Protocol, runtime_checkable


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
