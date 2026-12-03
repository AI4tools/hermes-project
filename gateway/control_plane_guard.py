"""S7a — the control plane must not touch disk.

"Which code may write" is easy to *intend* and easy to lose: one ``Path.write_text``
added to a request handler and the control plane starts owning state that belongs
to the execution domain. This module makes the constraint checkable: while a
guard is armed, any write attempted from a ``gateway.*`` frame whose module is not
on the allowlist raises :class:`ControlPlaneWriteError` with the path and a short
stack summary.

The allowlist is the persistence layer only. Everything else in ``gateway/`` is
request handling: it may *ask* a store to write, never write itself.

Arming is explicit (``HERMES_CONTROL_PLANE_GUARD=1`` at the process level, or
``with control_plane_guard():`` around a call in a test), because the guard
patches ``builtins.open`` and every process that has not opted in must keep its
existing behaviour exactly.
"""

from __future__ import annotations

import builtins
import functools
import inspect
import io
import os
import shutil
import sys
import threading
import traceback
from contextlib import contextmanager
from pathlib import Path

#: Modules allowed to write. Everything else under ``gateway/`` is request
#: handling and must delegate. Keep this list short and justified: each entry is
#: a promise that the file owns durable state rather than handling a request.
WRITE_ALLOWLIST: tuple[str, ...] = (
    "gateway.storage",          # the durable store implementations
    "gateway.session_store",    # session persistence
    "gateway.delivery_ledger",  # the outbox that makes delivery at-least-once
    "gateway.control_plane_guard",  # this module's own bookkeeping
)


class ControlPlaneWriteError(RuntimeError):
    """A write attempted from control-plane code that is not the persistence layer."""

    code = "control_plane_write"

    def __init__(self, target, module: str, stack: str):
        self.target = str(target)
        self.module = module
        self.stack = stack
        super().__init__(
            f"control plane must not write: {self.target!r} from {module}\n"
            f"Allowlisted: {', '.join(WRITE_ALLOWLIST) or '(none)'}\n"
            f"{stack}"
        )


#: Every guard that is currently armed, so nested arming works and the last one
#: out restores the originals.
_state = threading.local()
_ORIGINALS: dict[str, object] = {}
_INSTALL_LOCK = threading.Lock()


def _armed() -> bool:
    return getattr(_state, "depth", 0) > 0


def _allowlisted(module: str) -> bool:
    return any(module == allowed or module.startswith(allowed + ".") for allowed in WRITE_ALLOWLIST)


def _controlling_frame():
    """The nearest ``gateway.*`` frame *outside this module*, and its module name.

    This module's own frames (the wrappers and ``_check``) are skipped: otherwise
    the guard would find itself first and, being allowlisted, wave every write
    through.
    """
    frame = sys._getframe(1)

    while frame is not None:
        module = frame.f_globals.get("__name__", "")

        if isinstance(module, str) and module.startswith("gateway.") and module != __name__:
            return frame, module
        frame = frame.f_back

    return None, ""


def _summary(frame) -> str:
    lines = traceback.format_stack(frame, limit=6)

    return "".join("  " + line.strip() + "\n" for line in lines[-4:])


def _check(target) -> None:
    if not _armed():
        return

    frame, module = _controlling_frame()

    if frame is None or _allowlisted(module):
        return

    raise ControlPlaneWriteError(target, module, _summary(frame))


# ── wrappers ────────────────────────────────────────────────────────────────

def _wrap_open(original):
    @functools.wraps(original)
    def open_guard(file, mode="r", *args, **kwargs):
        if isinstance(mode, str) and any(flag in mode for flag in ("w", "a", "x", "+")):
            _check(getattr(file, "name", file) if not isinstance(file, (str, bytes, os.PathLike)) else file)

        return original(file, mode, *args, **kwargs)

    return open_guard


def _wrap_path_method(original, *, always_write: bool = True):
    @functools.wraps(original)
    def method_guard(self, *args, **kwargs):
        if always_write:
            _check(self)

        return original(self, *args, **kwargs)

    return method_guard


def _wrap_os(original, index: int = 0):
    @functools.wraps(original)
    def os_guard(*args, **kwargs):
        if args:
            _check(args[index])

        return original(*args, **kwargs)

    return os_guard


def _wrap_shutil(original):
    @functools.wraps(original)
    def shutil_guard(src, dst, *args, **kwargs):
        _check(dst)

        return original(src, dst, *args, **kwargs)

    return shutil_guard


def install_guard() -> None:
    """Patch the write entry points once (idempotent)."""
    with _INSTALL_LOCK:
        if _ORIGINALS:
            return

        _ORIGINALS["open"] = builtins.open
        builtins.open = _wrap_open(builtins.open)

        for name in ("write_text", "write_bytes", "touch", "mkdir", "unlink", "rename", "replace",
                     "rmdir"):
            original = getattr(Path, name, None)

            if original is not None:
                _ORIGINALS[f"Path.{name}"] = original
                setattr(Path, name, _wrap_path_method(original))

        for name in ("remove", "unlink", "rename", "replace", "mkdir", "makedirs", "rmdir"):
            original = getattr(os, name, None)

            if original is not None:
                _ORIGINALS[f"os.{name}"] = original
                setattr(os, name, _wrap_os(original, 1 if name in {"rename", "replace"} else 0))

        for name in ("copy", "copy2", "copyfile", "move", "rmtree"):
            original = getattr(shutil, name, None)

            if original is not None:
                _ORIGINALS[f"shutil.{name}"] = original
                setattr(shutil, name, _wrap_shutil(original))


def uninstall_guard() -> None:
    with _INSTALL_LOCK:
        if not _ORIGINALS:
            return

        builtins.open = _ORIGINALS.pop("open")

        for key in [k for k in _ORIGINALS if k.startswith("Path.")]:
            setattr(Path, key.split(".", 1)[1], _ORIGINALS.pop(key))

        for key in [k for k in _ORIGINALS if k.startswith("os.")]:
            setattr(os, key.split(".", 1)[1], _ORIGINALS.pop(key))

        for key in [k for k in _ORIGINALS if k.startswith("shutil.")]:
            setattr(shutil, key.split(".", 1)[1], _ORIGINALS.pop(key))


@contextmanager
def control_plane_guard():
    """Arm the guard for the duration of the block (nestable)."""
    install_guard()
    _state.depth = getattr(_state, "depth", 0) + 1

    try:
        yield
    finally:
        _state.depth = getattr(_state, "depth", 0) - 1


def guard_enabled_by_env() -> bool:
    return os.environ.get("HERMES_CONTROL_PLANE_GUARD", "").strip().lower() in {"1", "true", "yes", "on"}


def armed() -> bool:
    return _armed()


def check_write(target) -> None:
    """Public probe: raise exactly as a guarded write would (used by tests)."""
    _check(target)
