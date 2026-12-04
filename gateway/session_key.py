"""Scoped session keys (roadmap S3)."""

from __future__ import annotations

import os
import re
import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Iterable, Optional

SEP_SCOPE = "."
SEP_SESSION = ":"

_PART = re.compile(r"^[a-z0-9][a-z0-9_-]{0,31}$")

@dataclass(frozen=True)
class Scope:
    tenant: str = ""
    region: str = ""
    device: str = ""

    @property
    def is_empty(self) -> bool:
        return not (self.tenant or self.region or self.device)

    def as_key_prefix(self) -> str:
        return SEP_SCOPE.join((self.tenant, self.region, self.device))

    def __str__(self) -> str:  # audit-friendly
        return self.as_key_prefix() or "-"

EMPTY_SCOPE = Scope()

def _clean(part: Optional[str]) -> str:
    part = (part or "").strip()
    if not part:
        return ""
    if part != part.lower():
        raise ValueError(f"scope part {part!r} must be lowercase (case is a tenant boundary, not a typo)")
    if not _PART.match(part):
        raise ValueError(
            f"invalid scope part {part!r}: expected [a-z0-9][a-z0-9_-]*, <=32 chars")
    return part

def make_scope(tenant: Optional[str] = None, region: Optional[str] = None,
               device: Optional[str] = None) -> Scope:
    return Scope(_clean(tenant), _clean(region), _clean(device))

def region_from_env(default: str = "local") -> str:
    """Server-side region label. Set ``HERMES_REGION`` per listener (one env per"""
    return _clean(os.environ.get("HERMES_REGION", "")) or _clean(default) or "local"

def default_scope(tenant: Optional[str] = None, device: Optional[str] = None) -> Scope:
    return make_scope(tenant or os.environ.get("HERMES_TENANT", ""),
                      region_from_env(),
                      device or os.environ.get("HERMES_DEVICE", ""))

def build_key(session_id: str, scope: Scope) -> str:
    """``tenant.region.device:session_id``; an empty scope yields the bare id."""
    sid = str(session_id or "").strip()
    if not sid:
        raise ValueError("session_id must not be empty")
    if SEP_SESSION in sid:
        raise ValueError(f"session_id must not contain {SEP_SESSION!r}: {sid!r}")
    if scope.is_empty:
        return sid
    return f"{scope.as_key_prefix()}{SEP_SESSION}{sid}"

def parse_key(key: str) -> tuple[Scope, str]:
    """Split a key into ``(scope, session_id)``. A bare id is its own unscoped cell."""
    raw = str(key or "")
    if SEP_SESSION not in raw:
        return EMPTY_SCOPE, raw
    prefix, sid = raw.rsplit(SEP_SESSION, 1)
    if not sid:
        raise ValueError(f"session key has no id: {raw!r}")
    parts = prefix.split(SEP_SCOPE)
    if len(parts) != 3:
        raise ValueError(f"session key scope must be tenant.region.device: {raw!r}")
    return Scope(*(p or "" for p in parts)), sid

_SCOPE_ENV = ("HERMES_TENANT", "HERMES_REGION", "HERMES_DEVICE")

def explicit_scope() -> Scope:
    """The scope an operator configured, or EMPTY when nothing was configured."""
    if not any(os.environ.get(name, "").strip() for name in _SCOPE_ENV):
        return EMPTY_SCOPE
    return default_scope()

def route_key(session_key: str) -> str:
    """Normalize a routing key with the server-side scope."""
    raw = str(session_key or "")
    if not raw or SEP_SESSION in raw:
        return raw
    scope = explicit_scope()
    return raw if scope.is_empty else build_key(raw, scope)

def scope_of(key: str) -> Scope:
    try:
        return parse_key(key)[0]
    except ValueError:
        return EMPTY_SCOPE

def same_scope(a: str, b: str) -> bool:
    """True only when both keys carry the *same non-empty* scope."""
    sa, sb = scope_of(a), scope_of(b)
    if sa.is_empty or sb.is_empty:
        return False
    return sa == sb

def assert_same_scope(answer_key: str, request_key: str, *, what: str = "answer") -> None:
    """Refuse a cross-cell action. Raises ``PermissionError`` — callers turn this"""
    if same_scope(answer_key, request_key):
        return
    raise PermissionError(
        f"cross-scope {what} refused: {scope_of(answer_key) or '(unscoped)'} "
        f"cannot act on {scope_of(request_key) or '(unscoped)'}")

@dataclass
class SessionRecord:
    key: str
    scope: Scope = EMPTY_SCOPE
    caps: frozenset[str] = frozenset()
    readonly: bool = False
    archived: bool = False
    created_at: float = field(default_factory=time.time)
    rotated_from: str = ""
    rotated_to: str = ""

_sessions: dict[str, SessionRecord] = {}
_session_lock = threading.Lock()

def register_session(session_key: str, caps: Iterable[str] = (), *, scope: Scope | None = None) -> SessionRecord:
    """Record a session and the capability set it was minted with."""
    with _session_lock:
        record = _sessions.get(session_key)
        if record is None:
            record = SessionRecord(
                key=session_key,
                scope=scope if scope is not None else scope_of(session_key),
                caps=frozenset(caps),
            )
            _sessions[session_key] = record

        return record

def session_record(session_key: str) -> SessionRecord | None:
    with _session_lock:
        return _sessions.get(session_key)

def is_readonly(session_key: str) -> bool:
    record = session_record(session_key)

    return bool(record and record.readonly)

def rotate(session_key: str, caps: Iterable[str] = (), *, scope: Scope | None = None,
           now: float | None = None) -> str:
    """Mint the successor session and seal the old one."""
    old = register_session(session_key, caps, scope=scope)
    scope = scope or old.scope
    successor_id = f"{parse_key(session_key)[1]}-r{uuid.uuid4().hex[:8]}"
    new_key = build_key(successor_id, scope)

    with _session_lock:
        old.readonly = True
        old.archived = True
        old.rotated_to = new_key
        successor = SessionRecord(
            key=new_key,
            scope=scope,
            caps=frozenset(caps) or old.caps,
            created_at=float(now if now is not None else time.time()),
            rotated_from=session_key,
        )
        _sessions[new_key] = successor

    return new_key

def archive(session_key: str, *, now: float | None = None) -> bool:
    """Seal a session without minting a successor (logout, timeout, revoke)."""
    with _session_lock:
        record = _sessions.get(session_key)
        if record is None:
            return False
        record.readonly = True
        record.archived = True
        record.rotated_to = ""

        return True

def can_read_transcript(reader_key: str, owner_key: str) -> bool:
    """A successor may not read the transcript it was rotated from."""
    if reader_key == owner_key:
        return True  # a session may always read its own transcript

    owner = session_record(owner_key)

    if owner is not None and owner.archived:
        return False

    return same_scope(reader_key, owner_key) and not is_readonly(owner_key)
