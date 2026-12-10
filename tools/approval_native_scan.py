"""ctypes bridge to the native ``_scan_shell`` twin (``hxsh``).

Off by default: the caller must set ``HERMES_APPROVAL_NATIVE=1`` *and* point
``HERMES_APPROVAL_NATIVE_LIB`` at the shared library (or rely on the default
build path below). Everything degrades to the Python scanner when either is
missing, so a shipped tree without the binary behaves exactly as before.

Budget accounting is replayed in Python (one unit per step, plus the charge the
Python scanner would apply for a backtick span), because the native scanner runs
the whole string in one call. Two known approximations, both only reachable on
inputs that exhaust the parser budget:
  * ``$( ... )`` bodies are charged as one span instead of per inner step;
  * ``memo`` cache hits inside the recursion are not charged.
Neither changes a verdict; both change *when* ParserBudgetExceeded is raised.
"""

from __future__ import annotations

import ctypes
import os
import struct

KINDS = ("char", "esc", "quote", "subst", "comment")

DEFAULT_LIBS = (
    "F:/Project/AI/hermes-native/build/libhxsh.dll",
    os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                 "native", "libhxsh.dll"),
)


class _Step(ctypes.Structure):
    _fields_ = [
        ("kind", ctypes.c_int),
        ("i", ctypes.c_int),
        ("j", ctypes.c_int),
        ("quote", ctypes.c_char),
        ("charge", ctypes.c_int),
    ]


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


_lib = None
_loaded = False


def _load():
    global _lib, _loaded
    if _loaded:
        return _lib
    _loaded = True
    candidates = [os.environ.get("HERMES_APPROVAL_NATIVE_LIB")] + list(DEFAULT_LIBS)
    for path in candidates:
        if not path or not os.path.exists(path):
            continue
        try:
            lib = ctypes.CDLL(path)
        except OSError:
            continue
        lib.hx_shell_scan.restype = ctypes.c_int
        lib.hx_shell_scan.argtypes = [
            ctypes.c_char_p, ctypes.c_int, ctypes.POINTER(_Flags),
            ctypes.POINTER(_Step), ctypes.c_int, ctypes.POINTER(ctypes.c_int),
        ]
        _lib = lib
        break
    return _lib


def enabled() -> bool:
    return os.environ.get("HERMES_APPROVAL_NATIVE", "0") == "1" and _load() is not None


def scan(text: str, start: int = 0, end: int | None = None, *, subst: str = "",
         brace: bool = False, stop_unterminated: bool = False,
         naive_backtick: bool = False, comments: bool = False) -> list[tuple[str, int, int, str | None]]:
    """Same contract as ``_scan_shell``, materialized: [(kind, i, j, quote), ...]."""
    lib = _load()
    if lib is None:
        raise RuntimeError("native scanner library not available")

    raw = text.encode("utf-8")
    n = len(raw)
    flags = _Flags(
        start=start,
        end=n if end is None else len(text[:end].encode("utf-8")),
        subst_u=1 if "u" in subst else 0,
        subst_q=1 if "q" in subst else 0,
        brace=1 if brace else 0,
        comments=1 if comments else 0,
        stop_unterminated=1 if stop_unterminated else 0,
        naive_backtick=1 if naive_backtick else 0,
    )

    cap = max(64, n * 2)
    steps = (_Step * cap)()
    needed = ctypes.c_int(0)
    got = lib.hx_shell_scan(raw, n, ctypes.byref(flags), steps, cap, ctypes.byref(needed))
    if got < 0:
        cap = max(needed.value, 64)
        steps = (_Step * cap)()
        got = lib.hx_shell_scan(raw, n, ctypes.byref(flags), steps, cap, ctypes.byref(needed))
        if got < 0:
            raise RuntimeError("native scanner overflow")

    out = []
    for k in range(got):
        s = steps[k]
        quote = None if s.quote in (b"\x00", b"") else s.quote.decode("ascii")
        out.append((KINDS[s.kind], s.i, s.j, quote))
    return out


def scan_charged(text: str, start: int = 0, end: int | None = None, **kwargs):
    """Like :func:`scan` but also returns the per-step charge the C side recorded."""
    lib = _load()
    if lib is None:
        raise RuntimeError("native scanner library not available")
    raw = text.encode("utf-8")
    n = len(raw)
    flags = _Flags(
        start=start,
        end=n if end is None else len(text[:end].encode("utf-8")),
        subst_u=1 if "u" in kwargs.get("subst", "") else 0,
        subst_q=1 if "q" in kwargs.get("subst", "") else 0,
        brace=1 if kwargs.get("brace") else 0,
        comments=1 if kwargs.get("comments") else 0,
        stop_unterminated=1 if kwargs.get("stop_unterminated") else 0,
        naive_backtick=1 if kwargs.get("naive_backtick") else 0,
    )
    cap = max(64, n * 2)
    steps = (_Step * cap)()
    needed = ctypes.c_int(0)
    got = lib.hx_shell_scan(raw, n, ctypes.byref(flags), steps, cap, ctypes.byref(needed))
    if got < 0:
        cap = max(needed.value, 64)
        steps = (_Step * cap)()
        got = lib.hx_shell_scan(raw, n, ctypes.byref(flags), steps, cap, ctypes.byref(needed))
        if got < 0:
            raise RuntimeError("native scanner overflow")
    return [(KINDS[steps[k].kind], steps[k].i, steps[k].j,
             None if steps[k].quote in (b"\x00", b"") else steps[k].quote.decode("ascii"),
             steps[k].charge) for k in range(got)]

_STEP_FMT = "<iiiB3xi"  # kind, i, j, quote, pad, charge == sizeof(hx_step)
_STEP_SIZE = struct.calcsize(_STEP_FMT)
_buf = None


def scan_fast(text: str, start: int = 0, end: int | None = None, *, subst: str = "",
              brace: bool = False, stop_unterminated: bool = False,
              naive_backtick: bool = False, comments: bool = False):
    """Same stream as :func:`scan`, unpacked in bulk.

    Field-by-field ctypes access costs ~1 us per field, which dominates at ~900
    steps per command; one ``string_at`` + ``struct.iter_unpack`` is an order of
    magnitude cheaper.
    """
    global _buf
    lib = _load()
    if lib is None:
        raise RuntimeError("native scanner library not available")

    raw = text.encode("utf-8")
    n = len(raw)
    flags = _Flags(
        start=start,
        end=n if end is None else len(text[:end].encode("utf-8")),
        subst_u=1 if "u" in subst else 0,
        subst_q=1 if "q" in subst else 0,
        brace=1 if brace else 0,
        comments=1 if comments else 0,
        stop_unterminated=1 if stop_unterminated else 0,
        naive_backtick=1 if naive_backtick else 0,
    )

    cap = max(64, n * 2 + 8)
    if _buf is None or len(_buf) < cap:
        _buf = (_Step * cap)()
    needed = ctypes.c_int(0)
    got = lib.hx_shell_scan(raw, n, ctypes.byref(flags), _buf, cap, ctypes.byref(needed))
    if got < 0:
        cap = max(needed.value + 8, 64)
        _buf = (_Step * cap)()
        got = lib.hx_shell_scan(raw, n, ctypes.byref(flags), _buf, cap, ctypes.byref(needed))
        if got < 0:
            raise RuntimeError("native scanner overflow")
    if got == 0:
        return ()
    blob = ctypes.string_at(ctypes.byref(_buf), got * _STEP_SIZE)
    return tuple((KINDS[kind], i, j, None if quote == 0 else chr(quote), charge)
                 for kind, i, j, quote, charge in struct.iter_unpack(_STEP_FMT, blob))
