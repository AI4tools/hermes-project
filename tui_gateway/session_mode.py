"""Per-session Code/Plan posture, stored in ``state_meta``.

Deliberately not part of the frozen session policy: the user flips it from the composer and the
choice must survive restarts without rebuilding the session. The gateway reads it when it builds
(or rebuilds) the session's agent, so a switch applies to the NEXT turn — it never interrupts a
turn that is already streaming.
"""
from __future__ import annotations

import logging

logger = logging.getLogger(__name__)

MODE_CODE = "code"
MODE_PLAN = "plan"
MODES = (MODE_CODE, MODE_PLAN)

_KEY_PREFIX = "session_mode:"


def _session_db():
    """The state store that owns ``state_meta`` (same handle the goals manager uses)."""
    from hermes_cli.goals import _get_session_db
    return _get_session_db()


def mode_key(session_id: str) -> str:
    return f"{_KEY_PREFIX}{session_id}"


def read_mode(session_id: str | None, *, store=None) -> str:
    """Stored posture for *session_id*; ``code`` when unset, unreadable or unknown."""
    if not session_id:
        return MODE_CODE
    try:
        db = store if store is not None else _session_db()
        raw = db.state_meta.get(mode_key(session_id)) if db is not None else None
    except Exception:
        logger.debug("session mode read failed for %s", session_id, exc_info=True)
        return MODE_CODE
    return raw if raw in MODES else MODE_CODE


def write_mode(session_id: str, mode: str, *, store=None) -> str:
    """Persist *mode* for *session_id*; raises ``ValueError`` for an unknown posture."""
    normalized = str(mode or "").strip().lower()
    if normalized not in MODES:
        raise ValueError(f"mode must be one of {MODES}, got {mode!r}")
    db = store if store is not None else _session_db()
    if db is None:
        raise RuntimeError("session store unavailable")
    db.state_meta.set(mode_key(session_id), normalized)
    return normalized
