"""ctypes bridge to the native ``_scan_shell`` twin (``hxsh``).

Off by default: ``HERMES_APPROVAL_NATIVE=1`` plus a reachable library (via
``HERMES_APPROVAL_NATIVE_LIB`` or the default build path) is required. Anything
missing degrades to the Python scanner, so a tree without the binary behaves
exactly as before.

Two properties the C side must keep, both learned the hard way (45 test failures):

* **Code-point indexing** — Python indexes ``str`` by character, so the scanner
  receives U+... code points (``utf-32-le``) and returns code-point offsets. Byte
  offsets shift every index on hidden/bidi characters and break the obfuscation
  rules.
* **Budget** — the Python loop spends a unit per lexed step and raises at the
  first step it cannot afford; that bound is what keeps hostile input linear.
  The native call takes the remaining budget and reports where it ran out.
"""

from __future__ import annotations

import array
import ctypes
import os
import struct
import sys

KINDS = ("char", "esc", "quote", "subst", "comment")
_STEP_FMT = "<iiiii"  # kind, i, j, quote, charge
_STEP_SIZE = struct.calcsize(_STEP_FMT)

DEFAULT_LIBS = (
    "F:/Project/AI/hermes-native/build/libhxsh.dll",
    os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                 "native", "libhxsh.dll"),
)


class _Flags(ctypes.Structure):
    _fields_ = [
        ("start", ctypes.c_int),
        ("end", ctypes.c_int),
        ("subst_u", ctypes.c_int),
        ("subst_q", ctypes.c_int),
        ("brace", ctypes.c_int),
        ("comments", ctypes.c_int),
        ("stop_unterminated", ctypes.c_int),
        ("naive_backtick", ctypes.c_int),
    ]


class _Step(ctypes.Structure):
    _fields_ = [
        ("kind", ctypes.c_int),
        ("i", ctypes.c_int),
        ("j", ctypes.c_int),
        ("quote", ctypes.c_int),
        ("charge", ctypes.c_int),
    ]


_lib = None
_loaded = False
_buf = None


def _load():
    global _lib, _loaded
    if _loaded:
        return _lib
    _loaded = True
    for path in (os.environ.get("HERMES_APPROVAL_NATIVE_LIB"),) + DEFAULT_LIBS:
        if not path or not os.path.exists(path):
            continue
        try:
            lib = ctypes.CDLL(path)
        except OSError:
            continue
        lib.hx_scan_cp.restype = ctypes.c_int
        lib.hx_command_starts.restype = ctypes.c_int
        lib.hx_command_starts.argtypes = [
            ctypes.POINTER(ctypes.c_uint32), ctypes.c_int, ctypes.c_int,
            ctypes.POINTER(ctypes.c_int), ctypes.c_int,
            ctypes.POINTER(ctypes.c_int), ctypes.POINTER(ctypes.c_int), ctypes.POINTER(ctypes.c_int),
        ]
        lib.hx_read_word.restype = ctypes.c_int
        lib.hx_read_word.argtypes = [
            ctypes.POINTER(ctypes.c_uint32), ctypes.c_int, ctypes.c_int,
            ctypes.POINTER(ctypes.c_int), ctypes.POINTER(ctypes.c_int),
        ]
        lib.hx_scan_cp.argtypes = [
            ctypes.POINTER(ctypes.c_uint32), ctypes.c_int, ctypes.POINTER(_Flags),
            ctypes.c_int, ctypes.POINTER(_Step), ctypes.c_int,
            ctypes.POINTER(ctypes.c_int), ctypes.POINTER(ctypes.c_int),
            ctypes.POINTER(ctypes.c_int),
        ]
        _lib = lib
        break
    return _lib


def enabled() -> bool:
    return os.environ.get("HERMES_APPROVAL_NATIVE", "0") == "1" and _load() is not None


_cache_text = None
_cache_arr = None


def _code_points(text: str) -> array.array:
    """UTF-32 view of *text*, cached by identity: callers pass the same str object
    repeatedly (word after word), and re-encoding per word made the port O(n^2)."""
    global _cache_text, _cache_arr
    if text is _cache_text:
        return _cache_arr
    cps = array.array("I")
    cps.frombytes(text.encode("utf-32-le"))
    if sys.byteorder == "big":  # pragma: no cover - Windows/x86 only in practice
        cps.byteswap()
    _cache_text, _cache_arr = text, cps
    return cps


def scan_budgeted(text: str, start: int = 0, end: int | None = None, *, subst: str = "",
                  brace: bool = False, stop_unterminated: bool = False,
                  naive_backtick: bool = False, comments: bool = False,
                  budget: int = -1):
    """Run the native scanner; returns ``(steps, exceeded, remaining)``.

    ``steps`` are ``(kind, i, j, quote, charge)`` with code-point offsets; ``j``
    is -1 for an unterminated substitution. ``exceeded`` mirrors the point where
    the Python loop would have raised ``ParserBudgetExceeded``.
    """
    global _buf
    lib = _load()
    if lib is None:
        raise RuntimeError("native scanner library not available")

    cps = _code_points(text)
    n = len(cps)
    flags = _Flags(
        start=start,
        end=n if end is None else end,
        subst_u=1 if "u" in subst else 0,
        subst_q=1 if "q" in subst else 0,
        brace=1 if brace else 0,
        comments=1 if comments else 0,
        stop_unterminated=1 if stop_unterminated else 0,
        naive_backtick=1 if naive_backtick else 0,
    )

    cap = max(64, n + 8)
    if _buf is None or len(_buf) < cap:
        _buf = (_Step * cap)()
    needed = ctypes.c_int(0)
    exceeded = ctypes.c_int(0)
    remaining = ctypes.c_int(0)
    ptr = ctypes.cast(cps.buffer_info()[0], ctypes.POINTER(ctypes.c_uint32))
    got = lib.hx_scan_cp(ptr, n, ctypes.byref(flags), budget, _buf, cap,
                         ctypes.byref(needed), ctypes.byref(exceeded), ctypes.byref(remaining))
    if got < 0:
        cap = max(needed.value + 8, 64)
        _buf = (_Step * cap)()
        got = lib.hx_scan_cp(ptr, n, ctypes.byref(flags), budget, _buf, cap,
                             ctypes.byref(needed), ctypes.byref(exceeded), ctypes.byref(remaining))
        if got < 0:
            raise RuntimeError("native scanner overflow")

    if got == 0:
        return (), bool(exceeded.value), int(remaining.value)
    blob = ctypes.string_at(ctypes.byref(_buf), got * _STEP_SIZE)
    steps = tuple((KINDS[kind], i, j, None if quote == 0 else chr(quote), charge)
                  for kind, i, j, quote, charge in struct.iter_unpack(_STEP_FMT, blob))
    return steps, bool(exceeded.value), int(remaining.value)


def command_starts(text: str, budget: int = -1):
    """_(iter_shell_command_starts) scanning half: raw start offsets (code points)."""
    lib = _load()
    if lib is None:
        raise RuntimeError("native scanner library not available")
    cps = _code_points(text)
    n = len(cps)
    cap = max(32, n + 8)
    buf = (ctypes.c_int * cap)()
    needed = ctypes.c_int(0)
    exceeded = ctypes.c_int(0)
    remaining = ctypes.c_int(0)
    ptr = ctypes.cast(cps.buffer_info()[0], ctypes.POINTER(ctypes.c_uint32))
    got = lib.hx_command_starts(ptr, n, budget, buf, cap,
                                ctypes.byref(needed), ctypes.byref(exceeded), ctypes.byref(remaining))
    if got < 0:
        cap = max(needed.value + 8, 32)
        buf = (ctypes.c_int * cap)()
        got = lib.hx_command_starts(ptr, n, budget, buf, cap,
                                    ctypes.byref(needed), ctypes.byref(exceeded), ctypes.byref(remaining))
        if got < 0:
            raise RuntimeError("native command_starts overflow")
    return [buf[k] for k in range(got)], bool(exceeded.value), int(remaining.value)


def read_word(text: str, pos: int):
    """(start, end) of the raw shell word at *pos*, in code points."""
    lib = _load()
    if lib is None:
        raise RuntimeError("native scanner library not available")
    cps = _code_points(text)
    n = len(cps)
    start = ctypes.c_int(0)
    end = ctypes.c_int(0)
    ptr = ctypes.cast(cps.buffer_info()[0], ctypes.POINTER(ctypes.c_uint32))
    if lib.hx_read_word(ptr, n, pos, ctypes.byref(start), ctypes.byref(end)) < 0:
        raise RuntimeError("native read_word failed")
    return int(start.value), int(end.value)


def scan(text: str, start: int = 0, end: int | None = None, **kwargs):
    """Convenience: the step list only (unbudgeted)."""
    steps, _exceeded, _remaining = scan_budgeted(text, start, end, **kwargs)
    return steps
