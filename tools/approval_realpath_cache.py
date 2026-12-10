"""Process-wide cache for ``os.path.realpath``.

The approval detector resolves the same handful of paths (user home, HERMES_HOME,
temp dir, and their MSYS spellings) for *every* command it classifies, and on
Windows each resolve is a ``nt._getfinalpathname`` syscall — measured as 43% of
the detector's total time on a 367-command corpus.

Paths that matter here (home, install root, temp dir) do not move during a
session, so a bounded cache is safe and turns 9 syscalls per command into 0.
"""

from __future__ import annotations

import functools
import os


@functools.lru_cache(maxsize=4096)
def cached_realpath(raw: str) -> str:
    """``os.path.realpath(raw)`` with an LRU cache; never raises."""
    try:
        return os.path.realpath(raw)
    except Exception:
        return raw


def clear_cache() -> None:
    """Drop the cache (tests, or after an env change such as a new HOME)."""
    cached_realpath.cache_clear()
