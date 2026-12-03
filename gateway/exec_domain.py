"""S7b (in-process) — every session gets its own workspace, and cannot leave it.

The container version of this (S7c) would enforce the same rule with a mount
namespace. Until then the rule lives here: a session's tools resolve paths inside
``<HERMES_HOME>/workspaces/<tenant>/<region>/<device>/<session>/``, and anything
that resolves outside — ``..``, an absolute path, a symlink pointing elsewhere —
raises :class:`DomainEscape` instead of being silently followed.

Off by default (``HERMES_EXEC_DOMAIN=1`` turns it on), because rewriting the
paths a tool is handed changes behaviour by definition: staging it is the only
honest way to land it against a live app.
"""

from __future__ import annotations

import os
import shutil
from pathlib import Path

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
    """Resolve *path* inside the session workspace or raise :class:`DomainEscape`.

    A relative path is taken relative to the workspace root; an absolute path is
    only accepted when it already lies inside it. Symlinks are followed before the
    comparison, so a link pointing out of the workspace is an escape, not a door.
    """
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


#: Argument names that name a path a tool will write or run in.
PATH_ARG_KEYS = ("file_path", "path", "target_path", "target")
CWD_ARG_KEYS = ("cwd", "workdir", "working_directory")
