"""In-process memory attribution for the gateway (opt-in, read-only).

The stage-0 measurement showed module imports account for only ~120 MiB of the
619 MiB the gateway holds, so the remainder is runtime state that cannot be seen
from outside the process. This module dumps what only the process itself knows:

  * RSS / peak RSS and gc object counts by type (top N);
  * tracemalloc's top allocation sites (when tracing is enabled);
  * counts of the caches that grow with conversation history.

Enable with ``HERMES_MEM_PROBE=1`` (it starts tracemalloc at import, which costs
some CPU) and ``HERMES_MEM_PROBE_PATH`` to choose the output file. With the flag
unset nothing here runs and importing the module is free.
"""

from __future__ import annotations

import gc
import os
import sys
import time
import tracemalloc
from collections import Counter

_ENABLED = os.environ.get("HERMES_MEM_PROBE") == "1"
# tracemalloc both slows the process and fragments its heap, so a control run can
# measure RSS alone: HERMES_MEM_PROBE_TRACE=0.
_TRACE = os.environ.get("HERMES_MEM_PROBE_TRACE", "1") != "0"


def enabled() -> bool:
    return _ENABLED


_timer = None
_seen_modules: set[str] = set()


def start() -> None:
    """Begin tracing (and periodic snapshots) when the probe is enabled; idempotent."""
    global _timer
    if not _ENABLED:
        return
    if _TRACE and not tracemalloc.is_tracing():
        tracemalloc.start(25)
    if _timer is not None:
        return
    try:
        interval = float(os.environ.get("HERMES_MEM_PROBE_INTERVAL", "0") or 0)
    except ValueError:
        interval = 0.0
    if interval <= 0:
        return
    import threading

    def _loop() -> None:
        while True:
            time.sleep(interval)
            try:
                write(label="interval")
            except Exception:
                pass

    _timer = threading.Thread(target=_loop, name="mem-probe", daemon=True)
    _timer.start()


def _rss_bytes() -> int:
    try:
        import psutil

        return psutil.Process().memory_info().rss
    except Exception:
        return 0


def snapshot(label: str = "", top: int = 25) -> dict:
    """Collect one snapshot; safe to call whether or not tracing started."""
    info: dict = {
        "ts": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "label": label,
        "rss_mib": round(_rss_bytes() / 1048576, 1),
        "gc_objects": len(gc.get_objects()),
        "threads": _thread_count(),
    }

    objects = gc.get_objects()
    counts = Counter(type(obj).__name__ for obj in objects)
    info["object_types_top"] = counts.most_common(top)

    # Which module's functions are piling up: repeated imports create fresh
    # function objects, so grouping them by __module__ names the culprit.
    import types as _types

    fn_modules = Counter(
        getattr(obj, "__module__", None) or "<none>"
        for obj in objects
        if isinstance(obj, _types.FunctionType)
    )
    info["function_modules_top"] = fn_modules.most_common(10)

    if tracemalloc.is_tracing():
        current, peak = tracemalloc.get_traced_memory()
        info["tracemalloc_current_mib"] = round(current / 1048576, 1)
        info["tracemalloc_peak_mib"] = round(peak / 1048576, 1)
        sites = []
        for stat in tracemalloc.take_snapshot().statistics("lineno")[:top]:
            sites.append({
                "file": str(stat.traceback[0].filename),
                "line": stat.traceback[0].lineno,
                "size_mib": round(stat.size / 1048576, 2),
                "count": stat.count,
            })
        info["top_allocations"] = sites

    info["caches"] = _cache_counts()

    # Names of modules that appeared since the previous snapshot: repeated imports
    # show up here directly, instead of only as a rising sys.modules count.
    global _seen_modules
    current = set(sys.modules)
    new = sorted(current - _seen_modules) if _seen_modules else []
    _seen_modules = current
    info["new_modules"] = new[:60]
    info["new_modules_total"] = len(new)

    return info


def _thread_count() -> int:
    try:
        import threading

        return threading.active_count()
    except Exception:
        return -1


def _cache_counts() -> dict:
    """Best-effort counts for what grows with runtime history."""
    out: dict = {"sys_modules": len(sys.modules)}
    try:
        from tools.approval_realpath_cache import cached_realpath

        info = cached_realpath.cache_info()
        out["realpath_cache"] = {"currsize": info.currsize, "maxsize": info.maxsize}
        overlap = bool({k for k in out} & set())
        del overlap
    except Exception:
        pass
    try:
        import linecache

        out["linecache_entries"] = len(linecache.cache)
    except Exception:
        pass
    return out


def write(path: str | None = None, label: str = "") -> str:
    """Append one snapshot as JSON to *path* (default from the env), return it."""
    import json

    path = path or os.environ.get("HERMES_MEM_PROBE_PATH", "mem-probe.jsonl")
    data = snapshot(label)
    with open(path, "a", encoding="utf-8") as f:
        f.write(json.dumps(data, ensure_ascii=False) + "\n")
    return path


if __name__ == "__main__":
    start()
    print(write(label="standalone"))
    print(f"rss_mib={snapshot()['rss_mib']} tracing={tracemalloc.is_tracing()} pid={os.getpid()}")
    sys.exit(0)
